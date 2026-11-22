import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { requireStudentGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { createQuizIndexGuard, readableQuiz } from "./quiz-access.js";
import { findAttempt, finalizeIfOverdue } from "./quiz-attempts.js";
import { QUIZ_SCHEMA_VERSION, type FinalizedBy, type ResultRelease } from "./quiz.constants.js";
import { attemptExpired, attemptFinalized, attemptNotFinalized, attemptNotFound, attemptRevisionConflict, quizNotFound, quizNotOpen } from "./quiz.errors.js";
import {
  toAttemptPayload,
  toGrade,
  toReview,
  toStudentQuizSummary,
  type AttemptPayloadDto,
  type GradeDto,
  type ReviewItemDto,
  type StudentQuizSummaryDto,
} from "./quiz.mapper.js";
import { attemptDeadline, availabilityOf, gradeAnswers, resultReleased, sameAnswers } from "./quiz-rules.js";
import type { SaveAnswersInput } from "./quiz.schemas.js";
import { QuizAttempt, type QuizAttemptLean } from "./models/quiz-attempt.model.js";
import { Quiz, type QuizLean } from "./models/quiz.model.js";

/**
 * Student quizzes (contract §4, §7–§9, §11). The student of every query is the session user. The attempt is ONE document
 * per (quiz, student) guarded by the unique index; every change is ONE conditional update on the attempt
 * (`status: "in_progress"`, the expected `revision`, a deadline that has not passed). The score is computed here from the
 * stored key — nothing about it comes from a request. Overdue attempts are finalised lazily (`quiz-attempts.ts`).
 */

export interface StudentQuizList {
  group: { id: string; name: string };
  quizzes: StudentQuizSummaryDto[];
  pagination: Pagination;
}

export interface StartResult {
  /** `created` = a new attempt (201), `resumed` = the existing in-progress one (200). */
  outcome: "created" | "resumed";
  payload: AttemptPayloadDto;
}

export interface SaveResult {
  revision: number;
  savedAt: string;
}

export interface SubmitResult {
  quizId: string;
  submittedAt: string;
  /** The score is returned only when the release mode shows it now (Q-7); otherwise `null`. */
  result: GradeDto | null;
  resultReleased: boolean;
}

export interface StudentResultDto {
  released: boolean;
  resultRelease: ResultRelease;
  /** `closesAt` for `after_close` (the instant the result appears), else `null`. */
  availableAt: string | null;
  submittedAt: string | null;
  finalizedBy: FinalizedBy | null;
  result: (GradeDto & { review: ReviewItemDto[] }) | null;
}

export interface StudentQuizService {
  list(studentId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<StudentQuizList>;
  get(studentId: Types.ObjectId, quizId: string): Promise<StudentQuizSummaryDto & { group: { id: string; name: string } }>;
  start(studentId: Types.ObjectId, quizId: string): Promise<StartResult>;
  attempt(studentId: Types.ObjectId, quizId: string): Promise<AttemptPayloadDto>;
  saveAnswers(studentId: Types.ObjectId, quizId: string, input: SaveAnswersInput): Promise<SaveResult>;
  submit(studentId: Types.ObjectId, quizId: string, input: SaveAnswersInput): Promise<SubmitResult>;
  result(studentId: Types.ObjectId, quizId: string): Promise<StudentResultDto>;
}

export interface StudentQuizServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
}

const MINE = { schemaVersion: QUIZ_SCHEMA_VERSION } as const;
const isDuplicateKey = (error: unknown): boolean => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000;

export function createStudentQuizService(options: StudentQuizServiceOptions = {}): StudentQuizService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createQuizIndexGuard();

  /** The `409` that answers a write on an attempt that is no longer in progress. */
  const closedAttempt = (attempt: QuizAttemptLean): AppError => (attempt.finalizedBy === "deadline" ? attemptExpired() : attemptFinalized());

  /** Checks the submitted answers against the stored quiz (existing question, option of THAT question). */
  function validateAnswers(quiz: QuizLean, input: SaveAnswersInput): Array<{ questionId: Types.ObjectId; optionId: Types.ObjectId }> {
    const byQuestion = new Map(quiz.questions.map((q) => [q.id.toString(), new Set(q.options.map((o) => o.id.toString()))]));
    const issues: Array<{ path: string; code: string; message: string }> = [];
    input.answers.forEach((answer, index) => {
      const options = byQuestion.get(answer.questionId);
      if (!options) issues.push({ path: `answers.${index}.questionId`, code: "invalid_format", message: "Unknown question" });
      else if (!options.has(answer.optionId)) issues.push({ path: `answers.${index}.optionId`, code: "invalid_enum", message: "Value is not one of the allowed options" });
    });
    if (issues.length > 0) throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", issues);
    return input.answers.map((a) => ({ questionId: new Types.ObjectId(a.questionId), optionId: new Types.ObjectId(a.optionId) }));
  }

  /** The student's attempt, finalised first when overdue. `null` when there is none. */
  async function currentAttempt(quiz: QuizLean, studentId: Types.ObjectId, at: Date): Promise<QuizAttemptLean | null> {
    const found = await findAttempt(quiz._id, studentId);
    return found ? finalizeIfOverdue(quiz, found, at) : null;
  }

  /** Explains why a conditional attempt write did not match (and reports the right `409`, or retries an identical save). */
  async function explainWrite(quiz: QuizLean, attemptId: Types.ObjectId, at: Date): Promise<QuizAttemptLean> {
    const current = await QuizAttempt.findById(attemptId).lean<QuizAttemptLean>();
    if (!current) throw attemptNotFound();
    const settled = await finalizeIfOverdue(quiz, current, at);
    if (settled.status !== "in_progress") throw closedAttempt(settled);
    return settled; // still in progress: the revision moved
  }

  const deadlineOpen = (at: Date) => ({ $or: [{ deadlineAt: null }, { deadlineAt: { $gt: at } }] });

  return {
    async list(studentId, groupId, { page, pageSize }) {
      const group = await requireStudentGroup(studentId, groupId);
      const at = now();
      const filter = { groupId: group._id, status: "published" as const, ...MINE };
      const [total, rows] = await Promise.all([Quiz.countDocuments(filter), Quiz.find(filter).sort({ _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QuizLean[]>()]);
      const attempts = rows.length ? await QuizAttempt.find({ quizId: { $in: rows.map((q) => q._id) }, studentId, ...MINE }).lean<QuizAttemptLean[]>() : [];
      const byQuiz = new Map(attempts.map((a) => [a.quizId.toString(), a]));
      const summaries: StudentQuizSummaryDto[] = [];
      for (const quiz of rows) {
        const found = byQuiz.get(quiz._id.toString()) ?? null;
        summaries.push(toStudentQuizSummary(quiz, found ? await finalizeIfOverdue(quiz, found, at) : null, at));
      }
      return { group: { id: group._id.toString(), name: group.name }, quizzes: summaries, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
    },

    async get(studentId, quizId) {
      const { quiz, group } = await readableQuiz(studentId, quizId);
      const at = now();
      const attempt = await currentAttempt(quiz, studentId, at);
      return { ...toStudentQuizSummary(quiz, attempt, at), group: { id: group._id.toString(), name: group.name } };
    },

    async start(studentId, quizId) {
      await ensureIndexes();
      const read = await readableQuiz(studentId, quizId);
      let quiz = read.quiz;
      const at = now();

      const resume = async (): Promise<StartResult | null> => {
        const existing = await currentAttempt(quiz, studentId, now());
        if (!existing) return null;
        if (existing.status !== "in_progress") throw closedAttempt(existing);
        return { outcome: "resumed", payload: toAttemptPayload(quiz, existing, now()) };
      };

      const resumed = await resume();
      if (resumed) return resumed;

      const state = availabilityOf(quiz, at);
      if (state !== "open") throw quizNotOpen(state, quiz);

      // The lock (Q-9) is claimed BEFORE the attempt exists; the quiz is then re-read, because an edit that won the race
      // before the lock changed it, and nothing can change it afterwards.
      await Quiz.updateOne({ _id: quiz._id, status: "published", lockedAt: null, ...MINE }, { $set: { lockedAt: at } });
      const locked = await Quiz.findOne({ _id: quiz._id, status: "published", lockedAt: { $ne: null }, ...MINE }).lean<QuizLean>();
      if (!locked) throw quizNotFound();
      quiz = locked;
      const reopened = availabilityOf(quiz, at);
      if (reopened !== "open") throw quizNotOpen(reopened, quiz);

      try {
        const created = await QuizAttempt.create({
          quizId: quiz._id,
          groupId: quiz.groupId,
          teacherId: quiz.teacherId,
          studentId,
          status: "in_progress",
          startedAt: at,
          deadlineAt: attemptDeadline(at, quiz.durationMinutes, quiz.closesAt),
          answers: [],
          revision: 1,
          schemaVersion: QUIZ_SCHEMA_VERSION,
        });
        logger.info(`quizzes.attempt_started quizId=${quizId}`);
        return { outcome: "created", payload: toAttemptPayload(quiz, created.toObject() as QuizAttemptLean, at) };
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        // A parallel start won the unique index: this request is a resume of THAT attempt, never a second one.
        const winner = await resume();
        if (winner) return winner;
        throw error;
      }
    },

    async attempt(studentId, quizId) {
      const { quiz } = await readableQuiz(studentId, quizId);
      const at = now();
      const attempt = await currentAttempt(quiz, studentId, at);
      if (!attempt) throw attemptNotFound();
      if (attempt.status !== "in_progress") throw closedAttempt(attempt);
      return toAttemptPayload(quiz, attempt, at);
    },

    async saveAnswers(studentId, quizId, input) {
      const { quiz } = await readableQuiz(studentId, quizId);
      const answers = validateAnswers(quiz, input);
      const at = now();
      const existing = await currentAttempt(quiz, studentId, at);
      if (!existing) throw attemptNotFound();
      if (existing.status !== "in_progress") throw closedAttempt(existing);
      const saved = await QuizAttempt.findOneAndUpdate(
        { _id: existing._id, studentId, status: "in_progress", revision: input.revision, ...deadlineOpen(at) },
        { $set: { answers }, $inc: { revision: 1 } },
        { returnDocument: "after", projection: { revision: 1 } },
      ).lean<{ revision: number }>();
      if (saved) return { revision: saved.revision, savedAt: at.toISOString() };
      const current = await explainWrite(quiz, existing._id, at);
      // A retry of an already saved write (same answers) is a success; anything else must not overwrite a newer save.
      if (sameAnswers(current.answers, answers)) return { revision: current.revision, savedAt: at.toISOString() };
      throw attemptRevisionConflict(current.revision);
    },

    async submit(studentId, quizId, input) {
      const { quiz } = await readableQuiz(studentId, quizId);
      const answers = validateAnswers(quiz, input);
      const at = now();
      const existing = await currentAttempt(quiz, studentId, at);
      if (!existing) throw attemptNotFound();
      if (existing.status !== "in_progress") throw closedAttempt(existing);
      const grade = gradeAnswers(quiz.questions, answers);

      const write = (revision: number) =>
        QuizAttempt.findOneAndUpdate(
          { _id: existing._id, studentId, status: "in_progress", revision, ...deadlineOpen(at) },
          { $set: { answers, status: "submitted", submittedAt: at, finalizedBy: "student", ...grade }, $inc: { revision: 1 } },
          { returnDocument: "after" },
        ).lean<QuizAttemptLean>();

      let done = await write(input.revision);
      if (!done) {
        const current = await explainWrite(quiz, existing._id, at);
        // Another tab saved the SAME set meanwhile: the intent is identical, so submit against the current revision.
        if (!sameAnswers(current.answers, answers)) throw attemptRevisionConflict(current.revision);
        done = await write(current.revision);
        if (!done) {
          const after = await explainWrite(quiz, existing._id, at);
          throw attemptRevisionConflict(after.revision);
        }
      }
      logger.info(`quizzes.attempt_submitted quizId=${quizId}`);
      const released = resultReleased(quiz.resultRelease, true, quiz.closesAt, at);
      return { quizId, submittedAt: at.toISOString(), result: released ? toGrade(done) : null, resultReleased: released };
    },

    async result(studentId, quizId) {
      const { quiz } = await readableQuiz(studentId, quizId);
      const at = now();
      const attempt = await currentAttempt(quiz, studentId, at);
      if (!attempt) throw attemptNotFound();
      if (attempt.status !== "submitted") throw attemptNotFinalized();
      const released = resultReleased(quiz.resultRelease, true, quiz.closesAt, at);
      const grade = released ? toGrade(attempt) : null;
      return {
        released,
        resultRelease: quiz.resultRelease,
        availableAt: quiz.resultRelease === "after_close" ? (quiz.closesAt?.toISOString() ?? null) : null,
        submittedAt: attempt.submittedAt?.toISOString() ?? null,
        finalizedBy: attempt.finalizedBy,
        result: released && grade ? { ...grade, review: toReview(quiz, attempt) } : null,
      };
    },
  };
}

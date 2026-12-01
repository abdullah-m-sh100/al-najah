import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { User } from "../auth/models/user.model.js";
import { ownedGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { MEMBERSHIP_SCHEMA_VERSION } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import { createQuizIndexGuard, groupHasWorkspace, ownedQuiz } from "./quiz-access.js";
import { finalizeIfOverdue, finalizeOverdueForQuiz } from "./quiz-attempts.js";
import { QUIZ_SCHEMA_VERSION } from "./quiz.constants.js";
import { attemptNotFinalized, attemptNotFound, quizInvalid, quizLocked, quizNotFound, quizRevisionConflict, quizStatusConflict, quizWorkspaceUnsupported } from "./quiz.errors.js";
import {
  toGrade,
  toReview,
  toTeacherAttemptRow,
  toTeacherQuiz,
  toTeacherQuizSummary,
  type GradeDto,
  type Participation,
  type ReviewItemDto,
  type TeacherAttemptRowDto,
  type TeacherQuizDto,
  type TeacherQuizSummaryDto,
} from "./quiz.mapper.js";
import { buildQuestions, totalPointsOf } from "./quiz-rules.js";
import type { CreateQuizInput, UpdateQuizInput } from "./quiz.schemas.js";
import { QuizAttempt, type QuizAttemptLean } from "./models/quiz-attempt.model.js";
import { Quiz, type QuizLean } from "./models/quiz.model.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * Teacher quiz management (contract §4–§6, §10). Ownership: `teacherId` from the session in every filter. Every state
 * change is ONE conditional update holding the expected `revision` (and `lockedAt: null` for edits); losers get `409`.
 * No multi-document transaction is used or claimed.
 */

export interface TeacherQuizList {
  group: { id: string; name: string };
  quizzes: TeacherQuizSummaryDto[];
  pagination: Pagination;
}

export interface TeacherAttemptList {
  quiz: { id: string; title: string; totalPoints: number };
  attempts: TeacherAttemptRowDto[];
  pagination: Pagination;
  participation: Participation & { members: number };
}

export interface TeacherAttemptDetail {
  quiz: { id: string; title: string; totalPoints: number };
  attempt: TeacherAttemptRowDto;
  result: GradeDto | null;
  review: ReviewItemDto[];
}

export interface TeacherQuizService {
  list(teacherId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<TeacherQuizList>;
  create(teacherId: Types.ObjectId, groupId: string, input: CreateQuizInput): Promise<TeacherQuizDto>;
  get(teacherId: Types.ObjectId, quizId: string): Promise<{ quiz: TeacherQuizDto; group: { id: string; name: string } }>;
  update(teacherId: Types.ObjectId, quizId: string, input: UpdateQuizInput): Promise<TeacherQuizDto>;
  publish(teacherId: Types.ObjectId, quizId: string, revision: number): Promise<TeacherQuizDto>;
  attempts(teacherId: Types.ObjectId, quizId: string, query: { page: number; pageSize: number }): Promise<TeacherAttemptList>;
  attempt(teacherId: Types.ObjectId, quizId: string, attemptId: string): Promise<TeacherAttemptDetail>;
}

export interface TeacherQuizServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  notifier?: NotificationDispatcher;
}

const MINE = { schemaVersion: QUIZ_SCHEMA_VERSION } as const;

/** Started / submitted counts per quiz (one aggregate over the `quizId_1_studentId_1` prefix). */
async function participationOf(quizIds: Types.ObjectId[]): Promise<Map<string, Participation>> {
  const map = new Map<string, Participation>();
  if (quizIds.length === 0) return map;
  const rows = await QuizAttempt.aggregate<{ _id: { quizId: Types.ObjectId; status: string }; n: number }>([
    { $match: { quizId: { $in: quizIds }, ...MINE } },
    { $group: { _id: { quizId: "$quizId", status: "$status" }, n: { $sum: 1 } } },
  ]);
  for (const row of rows) {
    const key = row._id.quizId.toString();
    const entry = map.get(key) ?? { started: 0, submitted: 0 };
    entry.started += row.n;
    if (row._id.status === "submitted") entry.submitted += row.n;
    map.set(key, entry);
  }
  return map;
}

const NONE: Participation = { started: 0, submitted: 0 };

export function createTeacherQuizService(options: TeacherQuizServiceOptions = {}): TeacherQuizService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createQuizIndexGuard();
  const notifier = options.notifier;

  async function members(groupId: Types.ObjectId): Promise<number> {
    return Membership.countDocuments({ groupId, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION });
  }

  async function view(quiz: QuizLean, at: Date): Promise<TeacherQuizDto> {
    const [participation, count] = await Promise.all([participationOf([quiz._id]), members(quiz.groupId)]);
    return toTeacherQuiz(quiz, participation.get(quiz._id.toString()) ?? NONE, count, at);
  }

  /** Explains why a conditional quiz update did not match. */
  async function explain(teacherId: Types.ObjectId, quizId: Types.ObjectId, expected: { revision: number; draft?: boolean }): Promise<never> {
    const current = await Quiz.findOne({ _id: quizId, teacherId, ...MINE }).select("status revision lockedAt questions").lean<Pick<QuizLean, "status" | "revision" | "lockedAt" | "questions">>();
    if (!current) throw quizNotFound();
    if (expected.draft) {
      if (current.status !== "draft") throw quizStatusConflict(current.status);
      if (current.revision !== expected.revision) throw quizRevisionConflict(current.revision);
      throw quizInvalid("no_questions");
    }
    if (current.lockedAt !== null) throw quizLocked();
    throw quizRevisionConflict(current.revision);
  }

  return {
    async list(teacherId, groupId, { page, pageSize }) {
      const group = await ownedGroup(teacherId, groupId);
      const at = now();
      const filter = { groupId: group._id, teacherId, ...MINE };
      const [total, rows] = await Promise.all([Quiz.countDocuments(filter), Quiz.find(filter).sort({ _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QuizLean[]>()]);
      for (const quiz of rows) await finalizeOverdueForQuiz(quiz, at);
      const participation = await participationOf(rows.map((q) => q._id));
      return {
        group: { id: group._id.toString(), name: group.name },
        quizzes: rows.map((q) => toTeacherQuizSummary(q, participation.get(q._id.toString()) ?? NONE, at)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async create(teacherId, groupId, input) {
      await ensureIndexes();
      const group = await ownedGroup(teacherId, groupId);
      if (await groupHasWorkspace(group._id)) throw quizWorkspaceUnsupported();
      const questions = buildQuestions(input.questions);
      const created = await Quiz.create({
        groupId: group._id,
        teacherId,
        title: input.title,
        description: input.description,
        status: "draft",
        questions,
        totalPoints: totalPointsOf(questions),
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        durationMinutes: input.durationMinutes,
        resultRelease: input.resultRelease,
        revision: 1,
        schemaVersion: QUIZ_SCHEMA_VERSION,
      });
      logger.info(`quizzes.created quizId=${created._id.toString()} groupId=${group._id.toString()}`);
      return view(created.toObject() as QuizLean, now());
    },

    async get(teacherId, quizId) {
      let quiz = await ownedQuiz(teacherId, quizId);
      const at = now();
      await finalizeOverdueForQuiz(quiz, at);
      quiz = await ownedQuiz(teacherId, quizId);
      const group = await ownedGroup(teacherId, quiz.groupId.toString());
      return { quiz: await view(quiz, at), group: { id: group._id.toString(), name: group.name } };
    },

    async update(teacherId, quizId, input) {
      const _id = new Types.ObjectId(quizId);
      const questions = buildQuestions(input.questions);
      const updated = await Quiz.findOneAndUpdate(
        { _id, teacherId, ...MINE, lockedAt: null, revision: input.revision },
        {
          $set: {
            title: input.title,
            description: input.description,
            questions,
            totalPoints: totalPointsOf(questions),
            opensAt: input.opensAt,
            closesAt: input.closesAt,
            durationMinutes: input.durationMinutes,
            resultRelease: input.resultRelease,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: "after", runValidators: true },
      ).lean<QuizLean>();
      if (!updated) return explain(teacherId, _id, { revision: input.revision });
      return view(updated, now());
    },

    async publish(teacherId, quizId, revision) {
      const _id = new Types.ObjectId(quizId);
      const at = now();
      const published = await Quiz.findOneAndUpdate(
        { _id, teacherId, ...MINE, status: "draft", revision, "questions.0": { $exists: true } },
        { $set: { status: "published", publishedAt: at }, $inc: { revision: 1 } },
        { returnDocument: "after" },
      ).lean<QuizLean>();
      if (!published) return explain(teacherId, _id, { revision, draft: true });
      logger.info(`quizzes.published quizId=${quizId} teacherId=${teacherId.toString()}`);
      await notifyGroupEvent(notifier, published.groupId, (groupName) => ({
        type: "quiz_published",
        quizId: published._id,
        groupId: published.groupId,
        groupName,
        teacherId,
        title: published.title,
      }));
      return view(published, at);
    },

    async attempts(teacherId, quizId, { page, pageSize }) {
      const quiz = await ownedQuiz(teacherId, quizId);
      const at = now();
      await finalizeOverdueForQuiz(quiz, at);
      const filter = { quizId: quiz._id, ...MINE };
      const [total, rows, participation, count] = await Promise.all([
        QuizAttempt.countDocuments(filter),
        QuizAttempt.find(filter).sort({ _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QuizAttemptLean[]>(),
        participationOf([quiz._id]),
        members(quiz.groupId),
      ]);
      const users = rows.length ? await User.find({ _id: { $in: rows.map((r) => r.studentId) } }).select("fullName").lean<Array<{ _id: Types.ObjectId; fullName: string }>>() : [];
      const names = new Map(users.map((u) => [u._id.toString(), u.fullName]));
      return {
        quiz: { id: quiz._id.toString(), title: quiz.title, totalPoints: quiz.totalPoints },
        attempts: rows.map((r) => toTeacherAttemptRow(r, names.get(r.studentId.toString()) ?? "")),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        participation: { ...(participation.get(quiz._id.toString()) ?? NONE), members: count },
      };
    },

    async attempt(teacherId, quizId, attemptId) {
      const quiz = await ownedQuiz(teacherId, quizId);
      const found = await QuizAttempt.findOne({ _id: new Types.ObjectId(attemptId), quizId: quiz._id, ...MINE }).lean<QuizAttemptLean>();
      if (!found) throw attemptNotFound();
      const attempt = await finalizeIfOverdue(quiz, found, now());
      if (attempt.status !== "submitted") throw attemptNotFinalized();
      const student = await User.findById(attempt.studentId).select("fullName").lean<{ fullName: string }>();
      return {
        quiz: { id: quiz._id.toString(), title: quiz.title, totalPoints: quiz.totalPoints },
        attempt: toTeacherAttemptRow(attempt, student?.fullName ?? ""),
        result: toGrade(attempt),
        review: toReview(quiz, attempt),
      };
    },
  };
}

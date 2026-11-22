"use client";

import { ArrowDown, ArrowUp, CircleDot, ListChecks, Plus, ToggleLeft, Trash2 } from "lucide-react";
import { useRef, type Dispatch, type SetStateAction } from "react";

import { Button, Input, Textarea } from "@/components/ui";

import { QUIZ_COPY, quizFieldMessage } from "../copy";
import { newQuestionDraft, QUIZ_LIMITS, textLength, totalPointsOfDraft, type QuestionDraft, type QuizDraft, type QuizFieldCode } from "../quizzes";
import type { QuestionType, ResultRelease } from "../types";

const F = QUIZ_COPY.form;

export type DraftErrors = Record<string, QuizFieldCode>;

const RELEASES: ResultRelease[] = ["immediate", "after_close"];

/**
 * The quiz form (settings + the questions builder): a CONTROLLED component — the parent owns the draft, validates it with
 * `checkQuizDraft` and sends it. With `readOnly` (a locked quiz) every control is inert and nothing can be added or
 * removed: the lock is the server's rule; this only avoids offering what the server would refuse.
 */
export function QuizEditor({
  draft,
  setDraft,
  errors,
  clearError,
  readOnly,
  disabled,
}: {
  draft: QuizDraft;
  setDraft: Dispatch<SetStateAction<QuizDraft>>;
  errors: DraftErrors;
  clearError: (path: string) => void;
  readOnly: boolean;
  disabled: boolean;
}) {
  const inert = readOnly || disabled;
  const questionsHeading = useRef<HTMLHeadingElement>(null);
  const err = (path: string): string | undefined => (errors[path] ? quizFieldMessage(path, errors[path]) : undefined);

  const patch = (patcher: (current: QuizDraft) => QuizDraft, path?: string) => {
    setDraft(patcher);
    if (path) clearError(path);
  };
  const patchQuestion = (index: number, change: Partial<QuestionDraft>, path?: string) =>
    patch((d) => ({ ...d, questions: d.questions.map((q, i) => (i === index ? { ...q, ...change } : q)) }), path);

  const addQuestion = (type: QuestionType) => {
    const created = newQuestionDraft(type);
    patch((d) => ({ ...d, questions: [...d.questions, created] }), "questions");
    requestAnimationFrame(() => document.getElementById(`question-${created.key}-text`)?.focus());
  };
  const removeQuestion = (index: number) => {
    patch((d) => ({ ...d, questions: d.questions.filter((_, i) => i !== index) }));
    requestAnimationFrame(() => questionsHeading.current?.focus());
  };
  const moveQuestion = (index: number, by: -1 | 1) =>
    patch((d) => {
      const target = index + by;
      if (target < 0 || target >= d.questions.length) return d;
      const next = [...d.questions];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return { ...d, questions: next };
    });

  return (
    <div className="space-y-8">
      <section aria-labelledby="quiz-settings" className="space-y-5 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-7">
        <h2 id="quiz-settings" className="text-lg font-extrabold text-foreground">{F.settings}</h2>
        <Input
          label={F.title}
          name="title"
          placeholder={F.titlePlaceholder}
          hint={F.titleHint}
          value={draft.title}
          maxLength={QUIZ_LIMITS.title.max + 40}
          readOnly={inert}
          onChange={(e) => patch((d) => ({ ...d, title: e.target.value }), "title")}
          error={err("title")}
        />
        <Textarea
          label={F.description}
          name="description"
          rows={4}
          placeholder={F.descriptionPlaceholder}
          counter={F.counter(textLength(draft.description), QUIZ_LIMITS.description.max)}
          value={draft.description}
          readOnly={inert}
          onChange={(e) => patch((d) => ({ ...d, description: e.target.value }), "description")}
          error={err("description")}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Input label={F.opensAt} name="opensAt" type="datetime-local" value={draft.opensAt} readOnly={inert} onChange={(e) => patch((d) => ({ ...d, opensAt: e.target.value }), "opensAt")} error={err("opensAt")} />
          <Input label={F.closesAt} name="closesAt" type="datetime-local" value={draft.closesAt} readOnly={inert} onChange={(e) => patch((d) => ({ ...d, closesAt: e.target.value }), "closesAt")} error={err("closesAt")} />
        </div>
        <p className="-mt-2 text-sm text-muted">{F.windowHint}</p>
        <Input
          label={F.duration}
          name="durationMinutes"
          inputMode="numeric"
          hint={F.durationHint}
          value={draft.durationMinutes}
          readOnly={inert}
          className="sm:max-w-48"
          onChange={(e) => patch((d) => ({ ...d, durationMinutes: e.target.value }), "durationMinutes")}
          error={err("durationMinutes")}
        />
        <fieldset className="space-y-2" aria-describedby={err("resultRelease") ? "release-error" : undefined}>
          <legend className="text-sm font-semibold">{F.release}</legend>
          {RELEASES.map((value) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border p-3 has-[:checked]:border-secondary has-[:checked]:bg-light-blue">
              <input
                type="radio"
                name="resultRelease"
                value={value}
                checked={draft.resultRelease === value}
                disabled={inert}
                onChange={() => patch((d) => ({ ...d, resultRelease: value }), "resultRelease")}
                className="mt-1.5 size-4 accent-primary"
              />
              <span>
                <span className="block font-semibold">{QUIZ_COPY.release[value]}</span>
                <span className="block text-sm text-muted">{F.releaseHint[value]}</span>
              </span>
            </label>
          ))}
          {err("resultRelease") && (
            <p id="release-error" className="text-sm text-danger">
              {err("resultRelease")}
            </p>
          )}
        </fieldset>
      </section>

      <section aria-labelledby="quiz-questions" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="quiz-questions" ref={questionsHeading} tabIndex={-1} className="text-lg font-extrabold text-foreground outline-none">{F.questionsTitle}</h2>
          <p className="text-sm text-muted tabular-nums">
            {F.questionsCount(draft.questions.length, QUIZ_LIMITS.questionsPerQuiz)} · {F.totalPoints(totalPointsOfDraft(draft))}
          </p>
        </div>
        {err("questions") && <p className="text-sm text-danger" role="alert">{err("questions")}</p>}
        {draft.questions.length === 0 && <p className="rounded-control border border-dashed border-border bg-surface p-5 text-muted">{F.noQuestions}</p>}

        <ol className="space-y-4">
          {draft.questions.map((question, index) => {
            const base = `questions.${index}`;
            return (
              <li key={question.key} className="space-y-4 rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 font-extrabold text-foreground">
                    {question.type === "mcq" ? <ListChecks aria-hidden="true" className="size-5 text-primary" /> : <ToggleLeft aria-hidden="true" className="size-5 text-primary" />}
                    {F.questionNumber(index + 1)}
                    <span className="text-sm font-semibold text-subtle">· {QUIZ_COPY.questionType[question.type]}</span>
                  </p>
                  {!readOnly && (
                    <div className="flex flex-wrap gap-1">
                      <Button variant="ghost" size="sm" className="min-h-11" disabled={disabled || index === 0} aria-label={F.moveUp(index + 1)} onClick={() => moveQuestion(index, -1)}>
                        <ArrowUp aria-hidden="true" className="size-4" />
                      </Button>
                      <Button variant="ghost" size="sm" className="min-h-11" disabled={disabled || index === draft.questions.length - 1} aria-label={F.moveDown(index + 1)} onClick={() => moveQuestion(index, 1)}>
                        <ArrowDown aria-hidden="true" className="size-4" />
                      </Button>
                      <Button variant="ghost" size="sm" className="min-h-11 text-danger hover:bg-danger-soft" disabled={disabled} aria-label={F.removeQuestion(index + 1)} onClick={() => removeQuestion(index)}>
                        <Trash2 aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                  )}
                </div>

                <Textarea
                  id={`question-${question.key}-text`}
                  label={F.questionText}
                  name={`${base}.text`}
                  rows={3}
                  counter={F.counter(textLength(question.text), QUIZ_LIMITS.questionText.max)}
                  value={question.text}
                  readOnly={inert}
                  onChange={(e) => patchQuestion(index, { text: e.target.value }, `${base}.text`)}
                  error={err(`${base}.text`)}
                />

                {question.type === "mcq" ? (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">{F.correct}</legend>
                    {question.options.map((option, optionIndex) => (
                      <div key={optionIndex} className="flex items-start gap-2">
                        <input
                          type="radio"
                          name={`${question.key}-correct`}
                          checked={question.correctIndex === optionIndex}
                          disabled={inert}
                          aria-label={F.correctOption(optionIndex + 1)}
                          onChange={() => patchQuestion(index, { correctIndex: optionIndex })}
                          className="mt-3.5 size-4 shrink-0 accent-primary"
                        />
                        <div className="min-w-0 flex-1">
                          <Input
                            aria-label={F.option(optionIndex + 1)}
                            placeholder={F.option(optionIndex + 1)}
                            value={option}
                            readOnly={inert}
                            maxLength={QUIZ_LIMITS.optionText.max + 40}
                            onChange={(e) =>
                              patchQuestion(index, { options: question.options.map((o, i) => (i === optionIndex ? e.target.value : o)) }, `${base}.options.${optionIndex}`)
                            }
                            error={err(`${base}.options.${optionIndex}`)}
                          />
                        </div>
                        {!readOnly && question.options.length > QUIZ_LIMITS.mcqOptions.min && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="min-h-11 text-danger hover:bg-danger-soft"
                            disabled={disabled}
                            aria-label={F.removeOption(optionIndex + 1)}
                            onClick={() =>
                              patchQuestion(index, {
                                options: question.options.filter((_, i) => i !== optionIndex),
                                correctIndex: question.correctIndex === optionIndex ? 0 : question.correctIndex > optionIndex ? question.correctIndex - 1 : question.correctIndex,
                              })
                            }
                          >
                            <Trash2 aria-hidden="true" className="size-4" />
                          </Button>
                        )}
                      </div>
                    ))}
                    {err(`${base}.options`) && <p className="text-sm text-danger" role="alert">{err(`${base}.options`)}</p>}
                    {!readOnly && question.options.length < QUIZ_LIMITS.mcqOptions.max && (
                      <Button variant="outline" size="sm" className="min-h-11" disabled={disabled} onClick={() => patchQuestion(index, { options: [...question.options, ""] }, `${base}.options`)}>
                        <Plus aria-hidden="true" className="size-4" />
                        {F.addOption}
                      </Button>
                    )}
                  </fieldset>
                ) : (
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">{F.correct}</legend>
                    <div className="flex flex-wrap gap-3">
                      {[true, false].map((value) => (
                        <label key={String(value)} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border px-4 has-[:checked]:border-secondary has-[:checked]:bg-light-blue">
                          <input type="radio" name={`${question.key}-tf`} checked={question.correct === value} disabled={inert} onChange={() => patchQuestion(index, { correct: value })} className="size-4 accent-primary" />
                          <span className="font-semibold">{value ? F.trueLabel : F.falseLabel}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}

                <Input
                  label={F.points}
                  name={`${base}.points`}
                  inputMode="numeric"
                  hint={F.pointsHint}
                  value={question.points}
                  readOnly={inert}
                  className="sm:max-w-40"
                  onChange={(e) => patchQuestion(index, { points: e.target.value }, `${base}.points`)}
                  error={err(`${base}.points`)}
                />
              </li>
            );
          })}
        </ol>

        {!readOnly && draft.questions.length < QUIZ_LIMITS.questionsPerQuiz && (
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" className="min-h-11" disabled={disabled} onClick={() => addQuestion("mcq")}>
              <CircleDot aria-hidden="true" className="size-4" />
              {F.addMcq}
            </Button>
            <Button variant="outline" className="min-h-11" disabled={disabled} onClick={() => addQuestion("true_false")}>
              <ToggleLeft aria-hidden="true" className="size-4" />
              {F.addTrueFalse}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

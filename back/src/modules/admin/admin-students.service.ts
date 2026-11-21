import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION, type AccountStatus } from "../auth/auth.constants.js";
import { StudentProfile } from "../auth/models/student-profile.model.js";
import { User } from "../auth/models/user.model.js";
import { Group } from "../groups/models/group.model.js";
import { MEMBERSHIP_SCHEMA_VERSION, MEMBERSHIP_STATUSES, type MembershipStatus } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import {
  distinctTeacherCounts,
  emptyMembershipCounts,
  toAdminStudentDetails,
  toAdminStudentMembership,
  toAdminStudentSummary,
  toMembershipCounts,
  type AdminStudentDetailsDto,
  type AdminStudentMembershipDto,
  type AdminStudentRelationsDto,
  type AdminStudentSummaryDto,
  type MembershipCounts,
  type StudentProfileSource,
  type TeacherCounts,
  type StudentUserSource,
} from "./admin-students.mapper.js";
import type { ListStudentsQuery, StudentMembershipsQuery } from "./admin-students.schemas.js";
import { createNameSearchGuard } from "./student-directory-guard.js";
import { classifySearch, needsNameIndex, searchFilter } from "./student-search.js";

/**
 * The Admin Student directory (Sprint 4.5 P1; contracts 04 section L-N, 07). READ ONLY: this module has no write of any
 * kind (no insert, update, delete, upsert, `$out`/`$merge`); an automated test scans it for that.
 *
 * ONE student per row. The list never joins a student to each of their groups: the relations are shown on the details page
 * and on the membership list. Every path costs a FIXED number of batch queries, whatever the number of rows:
 *
 *   list         count + page + ONE aggregation over the page's memberships                  (3)
 *   details      student + profile + memberships (<= 501) + groups + teachers [+ aggregation if truncated] (5, or 6)
 *   memberships  student + count + page + groups + teachers                                  (5)
 *
 * A student record is `role: "student"` and `schemaVersion: 1`; pending registrations are not users and never appear.
 * Anything else answers the same `404 NOT_FOUND` (an id of a teacher, an admin, a legacy document, or nothing at all), so
 * the endpoint cannot be used to learn which role an id has.
 */

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface StudentListResult {
  students: AdminStudentSummaryDto[];
  pagination: Pagination;
}

export interface StudentMembershipsResult {
  memberships: AdminStudentMembershipDto[];
  pagination: Pagination;
}

export interface AdminStudentsService {
  list(query: ListStudentsQuery): Promise<StudentListResult>;
  get(studentId: string): Promise<{ student: AdminStudentDetailsDto }>;
  /**
   * The summary row of ONE student (the same fields and the same single aggregation as a list row), or `null` when the id is
   * not a student. Used by the status actions (P2-B) to answer with the student as it is after the change.
   */
  summary(studentId: string): Promise<AdminStudentSummaryDto | null>;
  memberships(studentId: string, query: StudentMembershipsQuery): Promise<StudentMembershipsResult>;
}

export interface AdminStudentsServiceOptions {
  /** Refuses the name search (503) until its index and backfill exist. Tests inject their own. */
  nameSearchGuard?: () => Promise<void>;
}

/** Relations are read from at most this many memberships of one student (contract 04 section M). */
export const RELATION_SCAN_LIMIT = 500;

/** The only fields ever read from `users`. Secrets are `select: false` and are never requested. */
const USER_FIELDS = "fullName email phone status statusChangedAt createdAt";
const STUDENTS = { role: "student", schemaVersion: SCHEMA_VERSION } as const;

const notFound = () => new AppError(404, "NOT_FOUND", "Student not found");

type LeanStudent = StudentUserSource & { _id: Types.ObjectId };
type LeanProfile = StudentProfileSource;
type CountRow = { _id: Types.ObjectId } & Partial<Record<MembershipStatus, number>> & { teachersCount?: number; currentTeachersCount?: number };
type RelationRow = { _id: Types.ObjectId; groupId: Types.ObjectId; teacherId: Types.ObjectId; status: MembershipStatus };
type LeanGroup = { _id: Types.ObjectId; name: string; workspaceId?: Types.ObjectId | null };
type LeanTeacher = { _id: Types.ObjectId; fullName: string; status: AccountStatus };

const idKey = (id: { toString(): string }): string => id.toString();
const unique = (ids: ReadonlyArray<Types.ObjectId>): Types.ObjectId[] => [...new Map(ids.map((id) => [idKey(id), id])).values()];

/**
 * The ONE aggregation that counts a page of students' memberships (list and, beyond the scan limit, details): per student the
 * count per status, the distinct teachers over every status (`teachersCount`) and the distinct teachers with at least one
 * `approved` membership (`currentTeachersCount`). `$match` starts with `studentId` (the prefix of the existing
 * `studentId_1_requestedAt_-1__id_-1` index), so no new index is needed; the cost is one pass over the page's memberships.
 * `$addToSet` makes a teacher count once however many groups they have; non-approved memberships contribute `null`, which the
 * `$filter` removes, so the current set is always a subset of the full set.
 */
export function buildMembershipCountsPipeline(studentIds: Types.ObjectId[]): Record<string, unknown>[] {
  return [
    { $match: { studentId: { $in: studentIds }, schemaVersion: MEMBERSHIP_SCHEMA_VERSION } },
    {
      $group: {
        _id: "$studentId",
        ...Object.fromEntries(MEMBERSHIP_STATUSES.map((status) => [status, { $sum: { $cond: [{ $eq: ["$status", status] }, 1, 0] } }])),
        teachers: { $addToSet: "$teacherId" },
        approvedTeachers: { $addToSet: { $cond: [{ $eq: ["$status", "approved"] }, "$teacherId", null] } },
      },
    },
    {
      $project: {
        ...Object.fromEntries(MEMBERSHIP_STATUSES.map((status) => [status, 1])),
        teachersCount: { $size: "$teachers" },
        currentTeachersCount: { $size: { $filter: { input: "$approvedTeachers", as: "teacher", cond: { $ne: ["$$teacher", null] } } } },
      },
    },
  ];
}

const pagination = (page: number, pageSize: number, total: number): Pagination => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

export function createAdminStudentsService(options: AdminStudentsServiceOptions = {}): AdminStudentsService {
  const nameSearchGuard = options.nameSearchGuard ?? createNameSearchGuard();

  const findStudent = (studentId: string): Promise<LeanStudent | null> =>
    User.findOne({ _id: new Types.ObjectId(studentId), ...STUDENTS }).select(USER_FIELDS).lean<LeanStudent>();

  /** One aggregation for a whole set of students: counts per status and distinct teachers. A missing row = no membership. */
  async function countsFor(studentIds: Types.ObjectId[]): Promise<Map<string, { counts: MembershipCounts; teachers: TeacherCounts }>> {
    if (studentIds.length === 0) return new Map();
    const rows = await Membership.aggregate<CountRow>(buildMembershipCountsPipeline(studentIds) as never);
    return new Map(
      rows.map((row) => [
        idKey(row._id),
        { counts: toMembershipCounts(row), teachers: { teachersCount: row.teachersCount ?? 0, currentTeachersCount: row.currentTeachersCount ?? 0 } },
      ]),
    );
  }

  /** Groups and teachers of a set of memberships: two batch queries, never one per row. */
  async function resolveRelated(rows: ReadonlyArray<{ groupId: Types.ObjectId; teacherId: Types.ObjectId }>) {
    const groupIds = unique(rows.map((row) => row.groupId));
    const teacherIds = unique(rows.map((row) => row.teacherId));
    const [groups, teachers] = await Promise.all([
      groupIds.length === 0 ? [] : Group.find({ _id: { $in: groupIds } }).select("name workspaceId").lean<LeanGroup[]>(),
      teacherIds.length === 0 ? [] : User.find({ _id: { $in: teacherIds }, role: "teacher" }).select("fullName status").lean<LeanTeacher[]>(),
    ]);
    return {
      groups: new Map(groups.map((group) => [idKey(group._id), group])),
      teachers: new Map(teachers.map((teacher) => [idKey(teacher._id), teacher])),
    };
  }

  return {
    async list({ status, q, page, pageSize }) {
      const search = classifySearch(q);
      if (search === null) throw new AppError(400, "VALIDATION_ERROR", "Invalid search query"); // the schema already refuses it
      // The name search never answers incompletely: until its index and the backfill exist it is a 503 (not an empty list).
      if (needsNameIndex(search)) await nameSearchGuard();

      const filter = { ...STUDENTS, ...(status ? { status } : {}), ...searchFilter(search) };
      const [total, users] = await Promise.all([
        User.countDocuments(filter),
        User.find(filter)
          // Stable order: newest first. `_id` is unique, so equal timestamps can never reorder between pages.
          .sort({ _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .select(USER_FIELDS)
          .lean<LeanStudent[]>(),
      ]);
      const counts = await countsFor(users.map((user) => user._id));
      return {
        students: users.map((user) => {
          const row = counts.get(idKey(user._id));
          return toAdminStudentSummary(user, row?.counts ?? emptyMembershipCounts(), row?.teachers ?? { teachersCount: 0, currentTeachersCount: 0 });
        }),
        pagination: pagination(page, pageSize, total),
      };
    },

    async summary(studentId) {
      const student = await findStudent(studentId);
      if (!student) return null;
      const row = (await countsFor([student._id])).get(idKey(student._id));
      return toAdminStudentSummary(student, row?.counts ?? emptyMembershipCounts(), row?.teachers ?? { teachersCount: 0, currentTeachersCount: 0 });
    },

    async get(studentId) {
      const student = await findStudent(studentId);
      if (!student) throw notFound();

      const [profile, scanned] = await Promise.all([
        StudentProfile.findOne({ userId: student._id }).select("ageCategory ageAssurance ageDeclaredAt").lean<LeanProfile>(),
        Membership.find({ studentId: student._id, schemaVersion: MEMBERSHIP_SCHEMA_VERSION })
          .sort({ requestedAt: -1, _id: -1 })
          .limit(RELATION_SCAN_LIMIT + 1)
          .select("groupId teacherId status")
          .lean<RelationRow[]>(),
      ]);
      const relationsTruncated = scanned.length > RELATION_SCAN_LIMIT;
      const rows = relationsTruncated ? scanned.slice(0, RELATION_SCAN_LIMIT) : scanned;
      const { groups, teachers } = await resolveRelated(rows);

      // The summary counts must be exact. Within the scan limit they are the scan itself (no extra query); beyond it one
      // aggregation counts them all.
      let counts = emptyMembershipCounts();
      let teacherCounts: TeacherCounts;
      if (relationsTruncated) {
        const exact = (await countsFor([student._id])).get(idKey(student._id));
        counts = exact?.counts ?? counts;
        teacherCounts = exact?.teachers ?? { teachersCount: 0, currentTeachersCount: 0 };
      } else {
        for (const row of rows) counts[row.status] += 1;
        teacherCounts = distinctTeacherCounts(rows);
      }

      const groupsByTeacher = new Map<string, number>();
      let unclassified = 0;
      let orphans = 0;
      for (const row of rows) {
        groupsByTeacher.set(idKey(row.teacherId), (groupsByTeacher.get(idKey(row.teacherId)) ?? 0) + 1);
        const group = groups.get(idKey(row.groupId));
        if (!group) orphans += 1;
        else if (!group.workspaceId) unclassified += 1;
        if (!teachers.has(idKey(row.teacherId))) orphans += 1;
      }
      if (orphans > 0) logger.warn(`admin.students.integrity.orphan_membership studentId=${idKey(student._id)} count=${orphans}`);

      const relations: AdminStudentRelationsDto = {
        teachers: [...groupsByTeacher.entries()].map(([id, groupsCount]) => {
          const teacher = teachers.get(id);
          return { id, fullName: teacher?.fullName ?? null, status: teacher?.status ?? null, groupsCount };
        }),
        // A subject is never inferred: it exists only for a group classified into a workspace (not before P3).
        subjects: [],
        unclassifiedGroupsCount: unclassified,
        relationsTruncated,
      };
      return { student: toAdminStudentDetails(toAdminStudentSummary(student, counts, teacherCounts), profile, relations) };
    },

    async memberships(studentId, { status, page, pageSize }) {
      const student = await findStudent(studentId);
      if (!student) throw notFound();

      const filter = { studentId: student._id, schemaVersion: MEMBERSHIP_SCHEMA_VERSION, ...(status ? { status } : {}) };
      const [total, rows] = await Promise.all([
        Membership.countDocuments(filter),
        Membership.find(filter)
          .sort({ requestedAt: -1, _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .select("groupId teacherId status requestedAt statusChangedAt removedBy")
          .lean<
            Array<RelationRow & { requestedAt: Date; statusChangedAt: Date; removedBy?: "teacher" | "student" | null }>
          >(),
      ]);
      const { groups, teachers } = await resolveRelated(rows);
      const orphans = rows.filter((row) => !groups.has(idKey(row.groupId)) || !teachers.has(idKey(row.teacherId))).length;
      if (orphans > 0) logger.warn(`admin.students.integrity.orphan_membership studentId=${idKey(student._id)} count=${orphans}`);
      return {
        memberships: rows.map((row) => toAdminStudentMembership(row, groups.get(idKey(row.groupId)), teachers.get(idKey(row.teacherId)))),
        pagination: pagination(page, pageSize, total),
      };
    },
  };
}

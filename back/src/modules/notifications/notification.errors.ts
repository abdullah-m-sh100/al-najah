import { AppError } from "../../utils/app-error.js";

/** Error answers of the notifications API (Sprint 7 contract §6, §7). */

export const notificationNotFound = () => new AppError(404, "NOT_FOUND", "Notification not found");

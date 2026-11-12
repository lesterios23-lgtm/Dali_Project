import { Op } from "sequelize";
import { User } from "../models/userModel.js";

/*
 * Usernames are display handles, not login identities (email is still the
 * login). They are generated from the email local part and kept unique.
 */
const clean = (value) => String(value || "")
  .toLowerCase()
  .replace(/[^a-z0-9._-]/g, "")
  .replace(/^[._-]+|[._-]+$/g, "")
  .slice(0, 34);

export const buildUsername = (source) => {
  const base = clean(source);
  return base.length >= 3 ? base : `user${Date.now().toString(36).slice(-5)}`;
};

export const uniqueUsername = async (source, { ignoreUserId = null } = {}) => {
  const base = buildUsername(source);
  let candidate = base;
  let suffix = 0;

  while (true) {
    const where = { username: candidate };
    if (ignoreUserId) where.id = { [Op.ne]: ignoreUserId };
    if (!(await User.findOne({ where, attributes: ["id"] }))) return candidate;
    suffix += 1;
    candidate = `${base.slice(0, 30)}${suffix}`;
    if (suffix > 999) return `${base.slice(0, 24)}${Date.now().toString(36)}`;
  }
};

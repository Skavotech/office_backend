import "dotenv/config";
import bcrypt from "bcryptjs";

import pool from "../config/db.js";

const resetPassword = async () => {
  try {
    const [, , username, newPassword] = process.argv;

    if (!username || !newPassword) {
      throw new Error(
        "Usage: node scripts/resetPassword.js <username> <newPassword>"
      );
    }

    if (newPassword.length < 8) {
      throw new Error(
        "Password must be at least 8 characters long."
      );
    }

    const [users] = await pool.execute(
      `
      SELECT id
      FROM users
      WHERE username = ?
      LIMIT 1
      `,
      [username.trim().toLowerCase()]
    );

    if (users.length === 0) {
      throw new Error("User not found.");
    }

    const hashedPassword = await bcrypt.hash(
      newPassword,
      12
    );

    await pool.execute(
      `
      UPDATE users
      SET
        password = ?,
        is_active = TRUE,
        must_change_password = TRUE
      WHERE id = ?
      `,
      [hashedPassword, users[0].id]
    );

    process.exit(0);
  } catch (error) {
    process.exit(1);
  }
};

resetPassword();
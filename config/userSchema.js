import pool from "./db.js";

export const ensureUserSchema = async () => {
  const [teamLeadColumn] = await pool.execute(
    "SHOW COLUMNS FROM users LIKE 'is_team_lead'"
  );

  if (!teamLeadColumn.length) {
    await pool.execute(
      "ALTER TABLE users ADD COLUMN is_team_lead BOOLEAN NOT NULL DEFAULT FALSE AFTER department"
    );
  }

  const [addressColumn] = await pool.execute(
    "SHOW COLUMNS FROM users LIKE 'address'"
  );

  if (!addressColumn.length) {
    await pool.execute(
      "ALTER TABLE users ADD COLUMN address TEXT NULL AFTER phone"
    );
  }

  const [emergencyContactColumn] = await pool.execute(
    "SHOW COLUMNS FROM users LIKE 'emergency_contact'"
  );

  if (!emergencyContactColumn.length) {
    await pool.execute(
      "ALTER TABLE users ADD COLUMN emergency_contact VARCHAR(255) NULL AFTER address"
    );
  }
};

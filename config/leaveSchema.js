import pool from "./db.js";

const DEFAULT_LEAVE_TYPES = [
  {
    name: "Casual Leave",
    code: "CL",
    annualAllocation: 12,
    isPaid: 1,
  },
  {
    name: "Sick Leave",
    code: "SL",
    annualAllocation: 10,
    isPaid: 1,
  },
  {
    name: "Unpaid Leave",
    code: "UL",
    annualAllocation: 0,
    isPaid: 0,
  },
];

export const ensureDefaultLeaveTypes = async () => {
  for (const leaveType of DEFAULT_LEAVE_TYPES) {
    const [existing] = await pool.execute(
      `
      SELECT id
      FROM leave_types
      WHERE LOWER(TRIM(name)) = LOWER(?)
         OR UPPER(TRIM(code)) = UPPER(?)
      LIMIT 1
      `,
      [leaveType.name, leaveType.code]
    );

    if (existing.length) continue;

    try {
      await pool.execute(
        `
        INSERT INTO leave_types (
          name,
          code,
          annual_allocation,
          is_paid,
          carry_forward,
          carry_forward_limit,
          max_consecutive_days,
          minimum_notice_days,
          is_active
        )
        VALUES (?, ?, ?, ?, 0, 0, 0, 0, 1)
        `,
        [
          leaveType.name,
          leaveType.code,
          leaveType.annualAllocation,
          leaveType.isPaid,
        ]
      );
    } catch (error) {
      if (error.code !== "ER_DUP_ENTRY") throw error;
    }
  }
};

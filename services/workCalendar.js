import pool from "../config/db.js";

export const getWorkCalendar = async (connection = pool) => {
  const [rows] = await connection.execute(
    `
    SELECT saturday_is_off AS saturdayOff
    FROM attendance_work_calendar
    WHERE id = 1
    `
  );

  if (!rows.length) {
    throw new Error("Company work calendar is not configured");
  }

  return {
    saturdayOff: Boolean(rows[0].saturdayOff),
  };
};

export const isWorkday = async (date, connection = pool) => {
  const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();

  if (dayOfWeek === 0) {
    return false;
  }

  if (dayOfWeek !== 6) {
    return true;
  }

  const calendar = await getWorkCalendar(connection);
  return !calendar.saturdayOff;
};

import pool from "../config/db.js";
import { getWorkCalendar } from "../services/workCalendar.js";

export const getCompanyWorkCalendar = async (_req, res) => {
  try {
    const calendar = await getWorkCalendar();
    return res.json({ success: true, calendar });
  } catch (error) {
    console.error("Get company work calendar error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load company work calendar",
    });
  }
};

export const updateCompanyWorkCalendar = async (req, res) => {
  const saturdayOff = req.body?.saturdayOff;

  if (typeof saturdayOff !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "saturdayOff must be a boolean",
    });
  }

  try {
    await pool.execute(
      `
      UPDATE attendance_work_calendar
      SET saturday_is_off = ?
      WHERE id = 1
      `,
      [saturdayOff]
    );

    const calendar = await getWorkCalendar();
    return res.json({
      success: true,
      message: "Company work calendar updated",
      calendar,
    });
  } catch (error) {
    console.error("Update company work calendar error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update company work calendar",
    });
  }
};

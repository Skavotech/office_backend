export const ATTENDANCE_POLICY = Object.freeze({
  checkInTime: "10:30 AM",
  lateAfterTime: "10:45:00",
  checkOutTime: "7:00 PM",
  overtimeAfterTime: "19:10:00",
  absenceAfterTime: "10:45:00",
});

export const LATE_AFTER_SECONDS = 10 * 60 * 60 + 45 * 60;
export const OVERTIME_AFTER_SECONDS = 19 * 60 * 60 + 10 * 60;
const SCHEDULED_CHECK_IN_SECONDS = 10 * 60 * 60 + 30 * 60;
const SCHEDULED_CHECK_OUT_SECONDS = 19 * 60 * 60;

export const calculateLateMinutes = (checkInSeconds) =>
  checkInSeconds === null || checkInSeconds <= LATE_AFTER_SECONDS
    ? 0
    : Math.ceil((checkInSeconds - SCHEDULED_CHECK_IN_SECONDS) / 60);

export const calculateOvertimeMinutes = (endTimeSeconds) =>
  endTimeSeconds === null || endTimeSeconds <= OVERTIME_AFTER_SECONDS
    ? 0
    : Math.ceil((endTimeSeconds - SCHEDULED_CHECK_OUT_SECONDS) / 60);

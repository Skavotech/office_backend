import express from "express";

import {
  checkIn,
  checkOut,
  createCorrectionRequest,
  endBreak,
  getAttendanceRecords,
  getCorrectionRequests,
  getMyAttendance,
  getMyCorrectionRequests,
  getTodayAttendance,
  markWorkFromHome,
  resolveCorrection,
  reviewCorrection,
  startBreak,
  updateAttendanceRecord,
} from "../controllers/attendanceController.js";
import {
  getCompanyWorkCalendar,
  updateCompanyWorkCalendar,
} from "../controllers/workCalendarController.js";
import { protect } from "../middleware/authMiddleware.js";
import {
  adminOnly,
  attendanceManagerOnly,
  employeeOnly,
} from "../middleware/roleMiddleware.js";

const router = express.Router();

router.use(protect);

// Employee self-service routes.
router.get("/mine", employeeOnly, getMyAttendance);
router.get("/work-calendar", getCompanyWorkCalendar);
router.put("/work-calendar", adminOnly, updateCompanyWorkCalendar);
router.post("/check-in", employeeOnly, checkIn);
router.post("/check-out", employeeOnly, checkOut);
router.post("/break/start", employeeOnly, startBreak);
router.post("/break/end", employeeOnly, endBreak);
router.get("/corrections/mine", employeeOnly, getMyCorrectionRequests);
router.post("/corrections", employeeOnly, createCorrectionRequest);

// Admin and HR attendance management routes.
router.get("/today", attendanceManagerOnly, getTodayAttendance);
router.get("/records", attendanceManagerOnly, getAttendanceRecords);
router.get("/corrections", attendanceManagerOnly, getCorrectionRequests);
router.put("/corrections/:id", attendanceManagerOnly, reviewCorrection);
router.patch("/corrections/:id/:action", attendanceManagerOnly, resolveCorrection);
router.put("/records/:userId/:date", attendanceManagerOnly, updateAttendanceRecord);
router.post("/work-from-home", employeeOnly, markWorkFromHome);
export default router;

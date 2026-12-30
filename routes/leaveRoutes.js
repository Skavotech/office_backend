import express from "express";

import {
  // Employee
  getLeaveTypes,
  getMyLeave,
  applyLeave,
  cancelMyLeave,

  // Review
  reviewLeave,

  // Admin
  getAllLeaves,
  getLeaveById,
  getLeaveCalendar,
  getEmployeeLeaveHistory,
  getEmployeeLeaveBalance,

  // Admin configuration
  createLeaveType,
  updateLeaveType,
  deleteLeaveType,
} from "../controllers/leaveController.js";

import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect);

/*
|--------------------------------------------------------------------------
| Static routes
|--------------------------------------------------------------------------
*/

// Leave types
router.get(
  "/types",
  getLeaveTypes
);

// Employee own leaves
router.get(
  "/mine",
  getMyLeave
);

// Admin calendar
router.get(
  "/calendar",
  getLeaveCalendar
);

// Admin employee history
router.get(
  "/history/:employeeId",
  getEmployeeLeaveHistory
);

// Admin employee balance
router.get(
  "/balance/:employeeId",
  getEmployeeLeaveBalance
);

// Admin all requests
router.get(
  "/",
  getAllLeaves
);

/*
|--------------------------------------------------------------------------
| Employee
|--------------------------------------------------------------------------
*/

// Apply
router.post(
  "/",
  applyLeave
);

// Cancel own pending request
router.patch(
  "/:id/cancel",
  cancelMyLeave
);

/*
|--------------------------------------------------------------------------
| Admin / HR / Manager
|--------------------------------------------------------------------------
*/

// View single request
router.get(
  "/:id",
  getLeaveById
);

// Existing review API
router.patch(
  "/:id/review",
  reviewLeave
);

// Admin-friendly aliases
router.patch(
  "/:id/approve",
  async (req, res, next) => {
    req.body = {
      ...req.body,
      action: "approve",
    };

    return reviewLeave(
      req,
      res,
      next
    );
  }
);

router.patch(
  "/:id/reject",
  async (req, res, next) => {
    req.body = {
      ...req.body,
      action: "reject",
    };

    return reviewLeave(
      req,
      res,
      next
    );
  }
);

/*
|--------------------------------------------------------------------------
| Admin Leave Configuration
|--------------------------------------------------------------------------
*/

// Create
router.post(
  "/types",
  createLeaveType
);

// Update
router.put(
  "/types/:id",
  updateLeaveType
);

// Soft delete
router.delete(
  "/types/:id",
  deleteLeaveType
);

export default router;
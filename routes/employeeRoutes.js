import express from "express";

import {
  getCoworkers,
  getEmployeeProfile,
} from "../controllers/employeeController.js";
import { protect } from "../middleware/authMiddleware.js";
import { employeeOnly } from "../middleware/roleMiddleware.js";

const router = express.Router();

router.use(protect, employeeOnly);

// Each employee can access only the profile attached to their own token.
router.get("/me", getEmployeeProfile);
router.get("/coworkers", getCoworkers);

export default router;

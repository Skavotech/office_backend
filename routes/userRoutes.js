import express from "express";

import {
  createUser,
  getUsers,
  getUserById,
  updateUser,
  activateUser,
  deactivateUser,
  deleteUser,
  resetUserPassword,
} from "../controllers/userController.js";

import { protect } from "../middleware/authMiddleware.js";
import { adminOnly } from "../middleware/roleMiddleware.js";

const router = express.Router();

/*
|--------------------------------------------------------------------------
| All user management APIs require Admin
|--------------------------------------------------------------------------
*/

router.use(protect);
router.use(adminOnly);

/*
|--------------------------------------------------------------------------
| Create HR / Employee
|--------------------------------------------------------------------------
*/

router.post("/", createUser);

/*
|--------------------------------------------------------------------------
| Get all users
|--------------------------------------------------------------------------
*/

router.get("/", getUsers);

/*
|--------------------------------------------------------------------------
| Get single user
|--------------------------------------------------------------------------
*/

router.get("/:id", getUserById);

/*
|--------------------------------------------------------------------------
| Update user
|--------------------------------------------------------------------------
*/

router.put("/:id", updateUser);

/*
|--------------------------------------------------------------------------
| Permanently delete employee
|--------------------------------------------------------------------------
*/

router.delete("/:id", deleteUser);

/*
|--------------------------------------------------------------------------
| Deactivate user
|--------------------------------------------------------------------------
*/

router.patch(
  "/:id/deactivate",
  deactivateUser
);

router.patch("/:id/activate", activateUser);

/*
|--------------------------------------------------------------------------
| Reset password
|--------------------------------------------------------------------------
*/

router.patch(
  "/:id/reset-password",
  resetUserPassword
);

export default router;
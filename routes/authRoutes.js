import express from "express";

import {
  login,
  getMe,
  changePassword,
  logout,
} from "../controllers/authController.js";

import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

/*
|--------------------------------------------------------------------------
| Public
|--------------------------------------------------------------------------
*/

router.post("/login", login);

/*
|--------------------------------------------------------------------------
| Protected
|--------------------------------------------------------------------------
*/

router.get("/me", protect, getMe);

router.post(
  "/change-password",
  protect,
  changePassword
);

router.post(
  "/logout",
  protect,
  logout
);

export default router;
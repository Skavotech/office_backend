import "dotenv/config";

import express from "express";
import cors from "cors";
import pool from "./config/db.js";

import authRoutes from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import employeeRoutes from "./routes/employeeRoutes.js";
import attendanceRoutes from "./routes/attendanceRoutes.js";
import { ensureAttendanceSchema } from "./config/attendanceSchema.js";
import { ensureDefaultLeaveTypes } from "./config/leaveSchema.js";
import leaveRoutes from "./routes/leaveRoutes.js";
import recruitmentRoutes from "./routes/recruitmentRoutes.js";
import { startAbsenceAttendanceScheduler } from "./services/absenceAttendanceScheduler.js";
import { ensureRecruitmentSchema } from "./config/recruitmentSchema.js";
import { ensureUserSchema } from "./config/userSchema.js";
import { getAllowedOrigins, validateEnvironment } from "./config/environment.js";
const app = express();
const allowedOrigins = new Set(getAllowedOrigins());

app.use((req, res, next) => {
  cors({
    origin(origin, callback) {
      let sameHostLocalOrigin = false;
      if (origin && process.env.NODE_ENV !== "production") {
        try {
          const parsedOrigin = new URL(origin);
          sameHostLocalOrigin =
            parsedOrigin.protocol === "http:" &&
            parsedOrigin.port === "5173" &&
            parsedOrigin.hostname === req.hostname;
        } catch {
          sameHostLocalOrigin = false;
        }
      }

      callback(
        null,
        !origin || allowedOrigins.has(origin) || sameHostLocalOrigin
      );
    },
    credentials: true,
  })(req, res, next);
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "OfficeFlow API is running",
  });
});

app.get("/api/health/db", async (req, res) => {
  try {
    const [rows] = await pool.query(
      "SELECT 1 AS database_status"
    );

    res.json({
      success: true,
      message: "MySQL connected successfully",
      database: rows[0],
    });
  } catch (error) {
    console.error("Database health error:", error);

    res.status(500).json({
      success: false,
      message: "MySQL connection failed",
    });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/employee", employeeRoutes);
app.use("/api/attendance", attendanceRoutes);
app.use("/api/leaves", leaveRoutes);
app.use("/api/recruitment", recruitmentRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

app.use((error, req, res, next) => {
  console.error("Unhandled error:", error);

  res.status(500).json({
    success: false,
    message: "Internal server error",
  });
});

const PORT = Number(process.env.PORT || 5000);

const startServer = async () => {
  try {
    validateEnvironment();

    const connection = await pool.getConnection();

    await ensureUserSchema();

    await ensureAttendanceSchema();

    await ensureDefaultLeaveTypes();

    await ensureRecruitmentSchema();

    connection.release();

    startAbsenceAttendanceScheduler();

    app.listen(PORT, "0.0.0.0", () => {
      console.info(`OfficeFlow API listening on port ${PORT}`);
    });
  } catch (error) {
    console.error(
      "Backend startup failed:",
      error.message
    );

    process.exit(1);
  }
};

startServer();

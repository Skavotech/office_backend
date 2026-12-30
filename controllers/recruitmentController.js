import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import pool from "../config/db.js";

const requiredDocuments = [
  "Signed offer letter",
  "Government-issued identity proof",
  "Tax identification (PAN)",
  "Bank account proof",
  "Highest education certificate",
];

const defaultTasks = [
  ["Collect signed offer", "Pre-joining", "HR"],
  ["Prepare workstation and equipment", "Workplace", "IT"],
  ["Create company system access", "IT access", "IT"],
  ["Assign manager and team", "People", "HR"],
  ["Complete policy and security briefing", "Orientation", "HR"],
  ["Schedule first-week check-in", "Follow-up", "Manager"],
];

const departmentMap = new Map([
  ["sales", "sales"],
  ["marketing", "marketing"],
  ["digital marketing", "marketing"],
  ["developer", "developer"],
  ["development", "developer"],
  ["engineering", "developer"],
  ["tester", "tester"],
  ["qa", "tester"],
  ["quality assurance", "tester"],
  ["designer", "designer"],
  ["design", "designer"],
]);

const normalizeDepartment = (department) =>
  departmentMap.get(String(department || "").trim().toLowerCase()) || null;

const isValidDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
};

const respondNotFound = (res, resource) =>
  res.status(404).json({ success: false, message: `${resource} not found` });

const getOnboarding = async (connection, onboardingId, lock = false) => {
  const [rows] = await connection.execute(
    `
    SELECT
      o.id,
      o.candidate_id AS candidateId,
      o.joining_date AS joiningDate,
      o.status,
      o.employee_user_id AS employeeUserId,
      c.name AS employee,
      c.email,
      c.phone,
      c.position,
      c.department,
      c.experience,
      c.source,
      c.stage AS candidateStage
    FROM recruitment_onboarding o
    INNER JOIN recruitment_candidates c ON c.id = o.candidate_id
    WHERE o.id = ?
    ${lock ? "FOR UPDATE" : ""}
    `,
    [onboardingId]
  );

  return rows[0] || null;
};

const getOnboardingDetails = async (connection, onboardingId) => {
  const [tasks] = await connection.execute(
    `
    SELECT id, task, category, responsible, is_required AS isRequired,
           completed_at AS completedAt
    FROM recruitment_onboarding_tasks
    WHERE onboarding_id = ?
    ORDER BY id ASC
    `,
    [onboardingId]
  );
  const [documents] = await connection.execute(
    `
    SELECT id, document_type AS documentType, is_required AS isRequired,
         document_url AS documentUrl,
         file_name AS fileName, mime_type AS mimeType, file_size AS fileSize,
           status, review_note AS reviewNote, uploaded_at AS uploadedAt,
           reviewed_at AS reviewedAt
    FROM recruitment_onboarding_documents
    WHERE onboarding_id = ?
    ORDER BY id ASC
    `,
    [onboardingId]
  );

  return { tasks, documents };
};

export const getRecruitmentWorkspace = async (_req, res) => {
  try {
    const [jobs] = await pool.execute(`
      SELECT
        j.id, j.title, j.department, j.employment_type AS employmentType,
        j.location, j.openings, j.status, j.description,
        DATE_FORMAT(j.posted_date, '%Y-%m-%d') AS postedDate,
        COUNT(c.id) AS applications,
        COALESCE(SUM(c.stage = 'Shortlisted'), 0) AS shortlisted,
        COALESCE(SUM(c.stage = 'Interview'), 0) AS interviews
      FROM recruitment_jobs j
      LEFT JOIN recruitment_candidates c ON c.job_id = j.id
      GROUP BY j.id
      ORDER BY j.created_at DESC
    `);

    const [candidates] = await pool.execute(`
      SELECT
        c.id, c.job_id AS jobId, j.title AS jobTitle, c.name, c.email,
        c.phone, c.position, c.department, c.experience, c.source,
        c.stage, c.status, c.score, c.notes,
        DATE_FORMAT(c.created_at, '%Y-%m-%d') AS createdDate,
        (SELECT COUNT(*) FROM recruitment_interviews i WHERE i.candidate_id = c.id) AS interviewCount,
        o.id AS onboardingId,
        o.status AS onboardingStatus,
        o.employee_user_id AS employeeUserId
      FROM recruitment_candidates c
      LEFT JOIN recruitment_jobs j ON j.id = c.job_id
      LEFT JOIN recruitment_onboarding o ON o.candidate_id = c.id
      ORDER BY c.created_at DESC
    `);

    const [interviews] = await pool.execute(`
      SELECT
        i.id, i.candidate_id AS candidateId, c.name AS candidate,
        c.position, i.round, i.interviewer,
        DATE_FORMAT(i.interview_date, '%Y-%m-%d') AS date,
        TIME_FORMAT(i.interview_time, '%H:%i') AS time,
        i.mode, i.status, i.feedback
      FROM recruitment_interviews i
      INNER JOIN recruitment_candidates c ON c.id = i.candidate_id
      ORDER BY i.interview_date DESC, i.interview_time DESC
    `);

    const [onboardingRows] = await pool.execute(`
      SELECT
        o.id, o.candidate_id AS candidateId,
        DATE_FORMAT(o.joining_date, '%Y-%m-%d') AS joiningDate,
        o.status, o.employee_user_id AS employeeUserId,
        c.name AS employee, c.email, c.phone, c.position, c.department,
        c.stage AS candidateStage
      FROM recruitment_onboarding o
      INNER JOIN recruitment_candidates c ON c.id = o.candidate_id
      ORDER BY o.joining_date ASC, o.created_at DESC
    `);

    const onboarding = await Promise.all(
      onboardingRows.map(async (item) => {
        const details = await getOnboardingDetails(pool, item.id);
        const requiredTasks = details.tasks.filter((task) => task.isRequired);
        const completedTasks = requiredTasks.filter((task) => task.completedAt);
        const requiredDocs = details.documents.filter((doc) => doc.isRequired);
        const verifiedDocs = requiredDocs.filter(
          (doc) => doc.status === "Verified" && (doc.documentUrl || doc.fileName)
        );
        const totalSteps = requiredTasks.length + requiredDocs.length;
        const completedSteps = completedTasks.length + verifiedDocs.length;

        return {
          ...item,
          tasks: details.tasks.map((task) => ({
            ...task,
            completed: Boolean(task.completedAt),
          })),
          documents: details.documents,
          progress: totalSteps
            ? Math.round((completedSteps / totalSteps) * 100)
            : 0,
          taskSummary: {
            completed: completedTasks.length,
            total: requiredTasks.length,
          },
          documentSummary: {
            verified: verifiedDocs.length,
            total: requiredDocs.length,
          },
        };
      })
    );

    return res.json({
      success: true,
      jobs,
      candidates,
      interviews,
      onboarding,
    });
  } catch (error) {
    console.error("Get recruitment workspace error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load recruitment workspace",
    });
  }
};

export const createRecruitmentJob = async (req, res) => {
  const { title, department, employmentType, location, openings, description } =
    req.body || {};
  const openingCount = Number(openings);

  if (!String(title || "").trim() || !String(department || "").trim()) {
    return res.status(400).json({
      success: false,
      message: "Job title and department are required",
    });
  }
  if (!Number.isInteger(openingCount) || openingCount < 1) {
    return res.status(400).json({
      success: false,
      message: "Openings must be a positive whole number",
    });
  }

  try {
    const [result] = await pool.execute(
      `
      INSERT INTO recruitment_jobs
        (title, department, employment_type, location, openings, description, posted_date, created_by)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_DATE(), ?)
      `,
      [
        String(title).trim(),
        String(department).trim(),
        String(employmentType || "Full Time").trim(),
        String(location || "").trim(),
        openingCount,
        String(description || "").trim() || null,
        req.user.id,
      ]
    );

    return res.status(201).json({
      success: true,
      message: "Job opening created",
      job: { id: result.insertId },
    });
  } catch (error) {
    console.error("Create recruitment job error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create job opening",
    });
  }
};

export const updateRecruitmentJob = async (req, res) => {
  const {
    status,
    title,
    department,
    employmentType,
    location,
    openings,
    description,
  } = req.body || {};
  if (status !== undefined && !["Open", "Paused", "Closed"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Job status must be Open, Paused, or Closed",
    });
  }

  const updates = [];
  const values = [];
  const fields = [
    ["title", title, (value) => String(value).trim()],
    ["department", department, (value) => String(value).trim()],
    ["employment_type", employmentType, (value) => String(value).trim()],
    ["location", location, (value) => String(value).trim()],
    ["openings", openings, (value) => Number(value)],
    ["description", description, (value) => String(value || "").trim() || null],
    ["status", status, (value) => value],
  ];
  for (const [column, value, normalize] of fields) {
    if (value !== undefined) {
      updates.push(`${column} = ?`);
      values.push(normalize(value));
    }
  }
  if (!updates.length) {
    return res.status(400).json({
      success: false,
      message: "Provide at least one job field to update",
    });
  }
  if (
    (title !== undefined && !String(title).trim()) ||
    (department !== undefined && !String(department).trim()) ||
    (employmentType !== undefined && !String(employmentType).trim()) ||
    (location !== undefined && !String(location).trim()) ||
    (openings !== undefined &&
      (!Number.isInteger(Number(openings)) || Number(openings) < 1))
  ) {
    return res.status(400).json({
      success: false,
      message: "Job title, department, type, location, and positive whole-number openings are required",
    });
  }

  try {
    const [result] = await pool.execute(
      `UPDATE recruitment_jobs SET ${updates.join(", ")} WHERE id = ?`,
      [...values, req.params.jobId]
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM recruitment_jobs WHERE id = ?",
        [req.params.jobId]
      );
      if (!rows.length) return respondNotFound(res, "Job opening");
    }
    return res.json({ success: true, message: "Job opening updated" });
  } catch (error) {
    console.error("Update recruitment job error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update job opening",
    });
  }
};

export const deleteRecruitmentJob = async (req, res) => {
  try {
    const [result] = await pool.execute(
      "DELETE FROM recruitment_jobs WHERE id = ?",
      [req.params.jobId]
    );
    if (!result.affectedRows) return respondNotFound(res, "Job opening");
    return res.json({
      success: true,
      message: "Job opening deleted; linked candidates remain in the pipeline",
    });
  } catch (error) {
    console.error("Delete recruitment job error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to delete job opening",
    });
  }
};

export const createRecruitmentCandidate = async (req, res) => {
  const {
    jobId,
    name,
    email,
    phone,
    position,
    department,
    experience,
    source,
  } = req.body || {};
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const suppliedJobId = jobId || null;

  if (
    !String(name || "").trim() ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
    (!suppliedJobId &&
      (!String(position || "").trim() ||
        !String(department || "").trim()))
  ) {
    return res.status(400).json({
      success: false,
      message: "Name, valid email, position, and department are required",
    });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    let selectedJob = null;
    if (suppliedJobId) {
      const [jobs] = await connection.execute(
        "SELECT id, title, department, status FROM recruitment_jobs WHERE id = ? FOR UPDATE",
        [suppliedJobId]
      );
      if (!jobs.length) {
        await connection.rollback();
        return respondNotFound(res, "Job opening");
      }
      selectedJob = jobs[0];
      if (selectedJob.status !== "Open") {
        await connection.rollback();
        return res.status(400).json({
          success: false,
          message: "Candidates can only be added to open job openings",
        });
      }
    }

    const candidatePosition = String(position || "").trim();
    const candidateDepartment = String(department || "").trim();
    const [result] = await connection.execute(
      `
      INSERT INTO recruitment_candidates
        (job_id, name, email, phone, position, department, experience, source, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        selectedJob?.id || null,
        String(name).trim(),
        normalizedEmail,
        String(phone || "").trim() || null,
        selectedJob?.title || candidatePosition,
        selectedJob?.department || candidateDepartment,
        String(experience || "").trim() || null,
        String(source || "").trim() || null,
        req.user.id,
      ]
    );
    await connection.commit();
    transactionStarted = false;
    return res.status(201).json({
      success: true,
      message: "Candidate added",
      candidateId: result.insertId,
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Create recruitment candidate error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to add candidate",
    });
  } finally {
    connection?.release();
  }
};

export const updateRecruitmentCandidate = async (req, res) => {
  const candidateId = req.params.candidateId;
  const {
    stage,
    score,
    notes,
    name,
    email,
    phone,
    position,
    department,
    experience,
    source,
    jobId,
  } = req.body || {};
  const allowedStages = ["Screening", "Shortlisted", "Interview", "Selected", "Rejected"];
  if (stage !== undefined && !allowedStages.includes(stage)) {
    return res.status(400).json({
      success: false,
      message: "Choose a valid candidate stage",
    });
  }
  const candidateStatus = stage === undefined
    ? undefined
    : {
        Screening: "Screening",
        Shortlisted: "Shortlisted",
        Interview: "Interview Scheduled",
        Selected: "Selected",
        Rejected: "Rejected",
      }[stage];
  const suppliedJobId = jobId === undefined
    ? undefined
    : jobId === "" || jobId === null
      ? null
      : jobId;
  if (
    (name !== undefined && !String(name).trim()) ||
    (email !== undefined &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) ||
    (position !== undefined && !String(position).trim()) ||
    (department !== undefined && !String(department).trim())
  ) {
    return res.status(400).json({
      success: false,
      message: "Candidate name, valid email, position, and department are required",
    });
  }
  const numericScore =
    score === undefined || score === null || score === ""
      ? null
      : Number(score);
  if (
    numericScore !== null &&
    (!Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100)
  ) {
    return res.status(400).json({
      success: false,
      message: "Candidate score must be between 0 and 100",
    });
  }

  try {
    const fields = [];
    const values = [];
    if (suppliedJobId !== undefined) {
      if (suppliedJobId === null) {
        fields.push("job_id = NULL");
        if (position !== undefined) {
          fields.push("position = ?");
          values.push(String(position).trim());
        }
        if (department !== undefined) {
          fields.push("department = ?");
          values.push(String(department).trim());
        }
      } else {
        const [jobs] = await pool.execute(
          "SELECT id, title, department FROM recruitment_jobs WHERE id = ?",
          [suppliedJobId]
        );
        if (!jobs.length) return respondNotFound(res, "Job opening");
        fields.push("job_id = ?", "position = ?", "department = ?");
        values.push(jobs[0].id, jobs[0].title, jobs[0].department);
      }
    }
    const optionalFields = [
      ["name", name, (value) => String(value).trim()],
      ["email", email, (value) => String(value).trim().toLowerCase()],
      ["phone", phone, (value) => String(value).trim() || null],
      ["position", suppliedJobId ? undefined : position, (value) => String(value).trim()],
      ["department", suppliedJobId ? undefined : department, (value) => String(value).trim()],
      ["experience", experience, (value) => String(value).trim() || null],
      ["source", source, (value) => String(value).trim() || null],
    ];
    for (const [column, value, normalize] of optionalFields) {
      if (value !== undefined) {
        fields.push(`${column} = ?`);
        values.push(normalize(value));
      }
    }
    if (stage !== undefined) {
      fields.push("stage = ?", "status = ?");
      values.push(stage, candidateStatus);
    }
    if (numericScore !== null) {
      fields.push("score = ?");
      values.push(numericScore);
    }
    if (notes !== undefined) {
      fields.push("notes = ?");
      values.push(String(notes).trim() || null);
    }
    if (!fields.length) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one candidate field to update",
      });
    }
    values.push(candidateId);
    const [result] = await pool.execute(
      `
      UPDATE recruitment_candidates
      SET ${fields.join(", ")}
      WHERE id = ?
        AND NOT EXISTS (
          SELECT 1 FROM recruitment_onboarding
          WHERE candidate_id = recruitment_candidates.id
            AND status = 'Completed'
        )
      `,
      values
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        `
        SELECT c.id, o.status AS onboardingStatus
        FROM recruitment_candidates c
        LEFT JOIN recruitment_onboarding o ON o.candidate_id = c.id
        WHERE c.id = ?
        `,
        [candidateId]
      );
      if (!rows.length) return respondNotFound(res, "Candidate");
      if (rows[0].onboardingStatus === "Completed") {
        return res.status(409).json({
          success: false,
          message: "Completed hires cannot be edited",
        });
      }
    }
    return res.json({ success: true, message: "Candidate updated" });
  } catch (error) {
    console.error("Update recruitment candidate error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update candidate",
    });
  }
};

export const deleteRecruitmentCandidate = async (req, res) => {
  try {
    const [result] = await pool.execute(
      `
      DELETE FROM recruitment_candidates
      WHERE id = ?
        AND NOT EXISTS (
          SELECT 1 FROM recruitment_onboarding
          WHERE candidate_id = recruitment_candidates.id
        )
      `,
      [req.params.candidateId]
    );
    if (result.affectedRows) {
      return res.json({
        success: true,
        message: "Candidate deleted from the recruitment pipeline",
      });
    }
    const [rows] = await pool.execute(
      "SELECT id FROM recruitment_candidates WHERE id = ?",
      [req.params.candidateId]
    );
    if (!rows.length) return respondNotFound(res, "Candidate");
    return res.status(409).json({
      success: false,
      message: "Candidates with an onboarding record cannot be deleted",
    });
  } catch (error) {
    console.error("Delete recruitment candidate error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to delete candidate",
    });
  }
};

export const createRecruitmentInterview = async (req, res) => {
  const { candidateId, round, interviewer, date, time, mode } = req.body || {};
  if (
    !candidateId ||
    !String(round || "").trim() ||
    !String(interviewer || "").trim() ||
    !isValidDate(date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")
  ) {
    return res.status(400).json({
      success: false,
      message: "Candidate, round, interviewer, valid date, and time are required",
    });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [candidateRows] = await connection.execute(
      "SELECT id, stage FROM recruitment_candidates WHERE id = ? FOR UPDATE",
      [candidateId]
    );
    if (!candidateRows.length) {
      await connection.rollback();
      return respondNotFound(res, "Candidate");
    }
    const [result] = await connection.execute(
      `
      INSERT INTO recruitment_interviews
        (candidate_id, round, interviewer, interview_date, interview_time, mode, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      [
        candidateId,
        String(round).trim(),
        String(interviewer).trim(),
        date,
        time,
        String(mode || "Office").trim(),
        req.user.id,
      ]
    );

    if (candidateRows[0].stage === "Screening" || candidateRows[0].stage === "Shortlisted") {
      await connection.execute(
        `
        UPDATE recruitment_candidates
        SET stage = 'Interview', status = 'Interview Scheduled'
        WHERE id = ?
        `,
        [candidateId]
      );
    }
    await connection.commit();
    transactionStarted = false;
    return res.status(201).json({
      success: true,
      message: "Interview scheduled",
      interviewId: result.insertId,
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Schedule recruitment interview error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to schedule interview",
    });
  } finally {
    connection?.release();
  }
};

export const updateRecruitmentInterview = async (req, res) => {
  const { status, feedback } = req.body || {};
  if (!["Scheduled", "Completed", "Cancelled"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Interview status must be Scheduled, Completed, or Cancelled",
    });
  }
  try {
    const [result] = await pool.execute(
      `
      UPDATE recruitment_interviews
      SET status = ?, feedback = COALESCE(?, feedback)
      WHERE id = ?
      `,
      [
        status,
        feedback === undefined ? null : String(feedback).trim(),
        req.params.interviewId,
      ]
    );
    if (!result.affectedRows) return respondNotFound(res, "Interview");
    return res.json({ success: true, message: "Interview updated" });
  } catch (error) {
    console.error("Update recruitment interview error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update interview",
    });
  }
};

export const createRecruitmentOnboarding = async (req, res) => {
  const { candidateId, joiningDate } = req.body || {};
  if (!candidateId || !isValidDate(joiningDate)) {
    return res.status(400).json({
      success: false,
      message: "Selected candidate and valid joining date are required",
    });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [candidateRows] = await connection.execute(
      "SELECT id, stage FROM recruitment_candidates WHERE id = ? FOR UPDATE",
      [candidateId]
    );
    if (!candidateRows.length) {
      await connection.rollback();
      return respondNotFound(res, "Candidate");
    }
    if (candidateRows[0].stage !== "Selected") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Only selected candidates can start onboarding",
      });
    }

    const [existing] = await connection.execute(
      "SELECT id FROM recruitment_onboarding WHERE candidate_id = ?",
      [candidateId]
    );
    if (existing.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Onboarding has already been started for this candidate",
      });
    }

    const [result] = await connection.execute(
      `
      INSERT INTO recruitment_onboarding (candidate_id, joining_date, created_by)
      VALUES (?, ?, ?)
      `,
      [candidateId, joiningDate, req.user.id]
    );
    const onboardingId = result.insertId;
    for (const [task, category, responsible] of defaultTasks) {
      await connection.execute(
        `
        INSERT INTO recruitment_onboarding_tasks
          (onboarding_id, task, category, responsible, is_required)
        VALUES (?, ?, ?, ?, TRUE)
        `,
        [onboardingId, task, category, responsible]
      );
    }
    for (const documentType of requiredDocuments) {
      await connection.execute(
        `
        INSERT INTO recruitment_onboarding_documents
          (onboarding_id, document_type, is_required)
        VALUES (?, ?, TRUE)
        `,
        [onboardingId, documentType]
      );
    }
    await connection.commit();
    transactionStarted = false;
    return res.status(201).json({
      success: true,
      message: "Onboarding started with the standard checklist",
      onboardingId,
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Start recruitment onboarding error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to start onboarding",
    });
  } finally {
    connection?.release();
  }
};

export const updateOnboardingTask = async (req, res) => {
  const completed = req.body?.completed;
  if (typeof completed !== "boolean") {
    return res.status(400).json({
      success: false,
      message: "Task completion must be a boolean",
    });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [rows] = await connection.execute(
      `
      SELECT t.id, o.status AS onboardingStatus
      FROM recruitment_onboarding_tasks t
      INNER JOIN recruitment_onboarding o ON o.id = t.onboarding_id
      WHERE t.id = ?
      FOR UPDATE
      `,
      [req.params.taskId]
    );
    if (!rows.length) {
      await connection.rollback();
      return respondNotFound(res, "Onboarding task");
    }
    if (rows[0].onboardingStatus === "Completed") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Completed onboarding records are read-only",
      });
    }
    await connection.execute(
      `
      UPDATE recruitment_onboarding_tasks
      SET completed_at = ?, completed_by = ?
      WHERE id = ?
      `,
      [completed ? new Date() : null, completed ? req.user.id : null, req.params.taskId]
    );
    await connection.commit();
    transactionStarted = false;
    return res.json({ success: true, message: "Onboarding task updated" });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Update onboarding task error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update onboarding task",
    });
  } finally {
    connection?.release();
  }
};

export const saveOnboardingDocumentLink = async (req, res) => {
  const documentUrl = String(req.body?.documentUrl || "").trim();
  if (
    !documentUrl ||
    documentUrl.length > 2048 ||
    !/^https?:\/\//i.test(documentUrl)
  ) {
    return res.status(400).json({
      success: false,
      message: "Provide a valid http or https document link (up to 2048 characters)",
    });
  }

  try {
    const parsedUrl = new URL(documentUrl);
    if (!parsedUrl.hostname || parsedUrl.username || parsedUrl.password) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid public document link",
      });
    }
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Provide a valid http or https document link",
    });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [rows] = await connection.execute(
      `
      SELECT o.status AS onboardingStatus
      FROM recruitment_onboarding_documents d
      INNER JOIN recruitment_onboarding o ON o.id = d.onboarding_id
      WHERE d.id = ?
      FOR UPDATE
      `,
      [req.params.documentId]
    );
    if (!rows.length) {
      await connection.rollback();
      return respondNotFound(res, "Onboarding document");
    }
    if (rows[0].onboardingStatus === "Completed") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Completed onboarding records are read-only",
      });
    }

    await connection.execute(
      `
      UPDATE recruitment_onboarding_documents
      SET document_url = ?, status = 'Pending', review_note = NULL,
          uploaded_at = NOW(),
          reviewed_by = NULL, reviewed_at = NULL
      WHERE id = ?
      `,
      [documentUrl, req.params.documentId]
    );
    await connection.commit();
    transactionStarted = false;

    return res.json({ success: true, message: "Document link saved for review" });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Save onboarding document link error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to save onboarding document link",
    });
  } finally {
    connection?.release();
  }
};

export const reviewOnboardingDocument = async (req, res) => {
  const { status, reviewNote } = req.body || {};
  if (!["Verified", "Rejected"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Document status must be Verified or Rejected",
    });
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `
      SELECT d.id, d.storage_name AS storageName,
             d.document_url AS documentUrl,
             o.status AS onboardingStatus
      FROM recruitment_onboarding_documents d
      INNER JOIN recruitment_onboarding o ON o.id = d.onboarding_id
      WHERE d.id = ?
      FOR UPDATE
      `,
      [req.params.documentId]
    );
    if (!rows.length) {
      await connection.rollback();
      return respondNotFound(res, "Onboarding document");
    }
    if (rows[0].onboardingStatus === "Completed") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Completed onboarding records are read-only",
      });
    }
    if (!rows[0].storageName && !rows[0].documentUrl) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Add a document link before reviewing it",
      });
    }
    await connection.execute(
      `
      UPDATE recruitment_onboarding_documents
      SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW()
      WHERE id = ?
      `,
      [
        status,
        String(reviewNote || "").trim() || null,
        req.user.id,
        req.params.documentId,
      ]
    );
    await connection.commit();
    return res.json({ success: true, message: `Document ${status.toLowerCase()}` });
  } catch (error) {
    await connection.rollback();
    console.error("Review onboarding document error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to review onboarding document",
    });
  } finally {
    connection.release();
  }
};

export const downloadOnboardingDocument = async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `
      SELECT d.storage_name AS storageName, d.file_name AS fileName,
             d.mime_type AS mimeType
      FROM recruitment_onboarding_documents d
      INNER JOIN recruitment_onboarding o ON o.id = d.onboarding_id
      WHERE d.id = ?
      `,
      [req.params.documentId]
    );
    if (!rows.length || !rows[0].storageName) {
      return respondNotFound(res, "Onboarding document");
    }

    const { recruitmentUploadDirectory } = await import("../config/recruitmentUpload.js");
    const filePath = path.resolve(recruitmentUploadDirectory, rows[0].storageName);
    await fs.access(filePath);
    res.type(rows[0].mimeType || "application/octet-stream");
    return res.download(
      filePath,
      path.basename(rows[0].fileName || "employee-document"),
      (error) => {
        if (error && !res.headersSent) {
          console.error("Download onboarding document error:", error);
          res.status(500).json({
            success: false,
            message: "Unable to download onboarding document",
          });
        }
      }
    );
  } catch (error) {
    if (error.code === "ENOENT") return respondNotFound(res, "Onboarding document file");
    console.error("Download onboarding document error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to download onboarding document",
    });
  }
};

export const completeRecruitmentOnboarding = async (req, res) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const onboarding = await getOnboarding(
      connection,
      req.params.onboardingId,
      true
    );
    if (!onboarding) {
      await connection.rollback();
      return respondNotFound(res, "Onboarding record");
    }
    if (onboarding.status === "Completed" && onboarding.employeeUserId) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "This candidate is already an employee",
        employeeUserId: onboarding.employeeUserId,
      });
    }
    if (onboarding.candidateStage !== "Selected") {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Only selected candidates can be hired",
      });
    }

    const [tasks] = await connection.execute(
      `
      SELECT id FROM recruitment_onboarding_tasks
      WHERE onboarding_id = ? AND is_required = TRUE AND completed_at IS NULL
      FOR UPDATE
      `,
      [onboarding.id]
    );
    const [documents] = await connection.execute(
      `
      SELECT id FROM recruitment_onboarding_documents
      WHERE onboarding_id = ? AND is_required = TRUE
        AND ((document_url IS NULL AND storage_name IS NULL) OR status <> 'Verified')
      FOR UPDATE
      `,
      [onboarding.id]
    );
    if (tasks.length || documents.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "Complete all required onboarding tasks and verify every required document before hiring",
        incompleteTasks: tasks.length,
        incompleteDocuments: documents.length,
      });
    }

    const department = normalizeDepartment(onboarding.department);
    if (!department) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "The candidate department is not supported for employee accounts. Update the candidate to a supported department first.",
      });
    }

    const email = String(onboarding.email).trim().toLowerCase();
    const [existingEmail] = await connection.execute(
      "SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1 FOR UPDATE",
      [email]
    );
    if (existingEmail.length) {
      await connection.rollback();
      return res.status(409).json({
        success: false,
        message: "An employee account already uses this email address",
      });
    }

    const emailUsername = email.split("@")[0]
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, 45) || `employee${onboarding.candidateId}`;
    let username = emailUsername;
    let suffix = 1;
    while (true) {
      const [matchingUser] = await connection.execute(
        "SELECT id FROM users WHERE username = ? LIMIT 1",
        [username]
      );
      if (!matchingUser.length) break;
      username = `${emailUsername}${suffix}`;
      suffix += 1;
    }

    const joiningYear = String(onboarding.joiningDate).slice(0, 4);
    const employeeIdPrefix =
      `EMP-${joiningYear}-${String(onboarding.candidateId).padStart(4, "0")}`;
    let employeeId = employeeIdPrefix;
    suffix = 1;
    while (true) {
      const [matchingEmployee] = await connection.execute(
        "SELECT id FROM users WHERE employee_id = ? LIMIT 1",
        [employeeId]
      );
      if (!matchingEmployee.length) break;
      employeeId = `${employeeIdPrefix}-${suffix}`;
      suffix += 1;
    }

    const temporaryPassword = randomBytes(18).toString("base64url");
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const [userResult] = await connection.execute(
      `
      INSERT INTO users (
        employee_id, name, username, email, password, role, department,
        designation, phone, joining_date, employment_status, is_active,
        must_change_password
      )
      VALUES (?, ?, ?, ?, ?, 'employee', ?, ?, ?, ?, 'active', TRUE, TRUE)
      `,
      [
        employeeId,
        onboarding.employee,
        username,
        email,
        passwordHash,
        department,
        onboarding.position,
        onboarding.phone || null,
        onboarding.joiningDate,
      ]
    );

    await connection.execute(
      `
      UPDATE recruitment_onboarding
      SET status = 'Completed', employee_user_id = ?, completed_at = NOW()
      WHERE id = ?
      `,
      [userResult.insertId, onboarding.id]
    );
    await connection.execute(
      `
      UPDATE recruitment_candidates
      SET stage = 'Hired', status = 'Hired'
      WHERE id = ?
      `,
      [onboarding.candidateId]
    );
    await connection.commit();

    return res.status(201).json({
      success: true,
      message: "Onboarding completed and employee account created",
      employee: {
        id: userResult.insertId,
        employeeId,
        name: onboarding.employee,
        username,
        email,
        temporaryPassword,
        mustChangePassword: true,
      },
    });
  } catch (error) {
    await connection.rollback();
    if (error.code === "ER_DUP_ENTRY") {
      return res.status(409).json({
        success: false,
        message: "An employee account already exists for this candidate",
      });
    }
    console.error("Complete recruitment onboarding error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to complete onboarding and create employee account",
    });
  } finally {
    connection.release();
  }
};

export { requiredDocuments };

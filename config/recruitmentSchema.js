
import pool from "./db.js";

export const ensureRecruitmentSchema = async () => {
  // --------------------------------------------------
  // 1. Recruitment Jobs
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_jobs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(180) NOT NULL,
      department VARCHAR(80) NOT NULL,
      employment_type VARCHAR(40) NOT NULL DEFAULT 'Full Time',
      location VARCHAR(120) NOT NULL DEFAULT '',
      openings INT UNSIGNED NOT NULL DEFAULT 1,
      status VARCHAR(20) NOT NULL DEFAULT 'Open',
      description TEXT NULL,
      posted_date DATE NOT NULL,
      created_by BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      KEY recruitment_jobs_status_idx (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 2. Recruitment Candidates
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_candidates (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      job_id BIGINT UNSIGNED NULL,
      name VARCHAR(180) NOT NULL,
      email VARCHAR(254) NOT NULL,
      phone VARCHAR(40) NULL,
      position VARCHAR(180) NOT NULL,
      department VARCHAR(80) NOT NULL,
      experience VARCHAR(80) NULL,
      source VARCHAR(100) NULL,
      stage VARCHAR(30) NOT NULL DEFAULT 'Screening',
      status VARCHAR(40) NOT NULL DEFAULT 'Screening',
      score DECIMAL(5,2) NOT NULL DEFAULT 0,
      notes TEXT NULL,
      created_by BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      KEY recruitment_candidates_stage_idx (stage),
      KEY recruitment_candidates_email_idx (email),

      CONSTRAINT recruitment_candidates_job_fk
        FOREIGN KEY (job_id) REFERENCES recruitment_jobs(id)
        ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 3. Recruitment Interviews
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_interviews (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      candidate_id BIGINT UNSIGNED NOT NULL,
      round VARCHAR(80) NOT NULL,
      interviewer VARCHAR(180) NOT NULL,
      interview_date DATE NOT NULL,
      interview_time TIME NOT NULL,
      mode VARCHAR(100) NOT NULL DEFAULT 'Office',
      status VARCHAR(30) NOT NULL DEFAULT 'Scheduled',
      feedback TEXT NULL,
      created_by BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      KEY recruitment_interviews_date_idx (interview_date),

      CONSTRAINT recruitment_interviews_candidate_fk
        FOREIGN KEY (candidate_id) REFERENCES recruitment_candidates(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 4. Recruitment Onboarding
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_onboarding (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      candidate_id BIGINT UNSIGNED NOT NULL,
      joining_date DATE NOT NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'In Progress',
      employee_user_id BIGINT NULL,
      completed_at DATETIME NULL,
      created_by BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,

      UNIQUE KEY recruitment_onboarding_candidate_uq (candidate_id),

      CONSTRAINT recruitment_onboarding_candidate_fk
        FOREIGN KEY (candidate_id) REFERENCES recruitment_candidates(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 5. Recruitment Onboarding Tasks
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_onboarding_tasks (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      onboarding_id BIGINT UNSIGNED NOT NULL,
      task VARCHAR(180) NOT NULL,
      category VARCHAR(80) NOT NULL,
      responsible VARCHAR(80) NOT NULL DEFAULT 'HR',
      is_required BOOLEAN NOT NULL DEFAULT TRUE,
      completed_at DATETIME NULL,
      completed_by BIGINT NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

      KEY recruitment_tasks_onboarding_idx (onboarding_id),

      CONSTRAINT recruitment_tasks_onboarding_fk
        FOREIGN KEY (onboarding_id) REFERENCES recruitment_onboarding(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 6. Recruitment Onboarding Documents
  // --------------------------------------------------
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS recruitment_onboarding_documents (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      onboarding_id BIGINT UNSIGNED NOT NULL,
      document_type VARCHAR(120) NOT NULL,
      is_required BOOLEAN NOT NULL DEFAULT TRUE,
      document_url VARCHAR(2048) NULL,
      file_name VARCHAR(255) NULL,
      storage_name VARCHAR(255) NULL,
      mime_type VARCHAR(120) NULL,
      file_size BIGINT UNSIGNED NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      review_note TEXT NULL,
      uploaded_at DATETIME NULL,
      reviewed_by BIGINT NULL,
      reviewed_at DATETIME NULL,

      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

      KEY recruitment_documents_onboarding_idx (onboarding_id),

      CONSTRAINT recruitment_documents_onboarding_fk
        FOREIGN KEY (onboarding_id) REFERENCES recruitment_onboarding(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // --------------------------------------------------
  // 7. Ensure document_url Column Exists
  // --------------------------------------------------
  const [documentUrlColumn] = await pool.execute(`
    SHOW COLUMNS FROM recruitment_onboarding_documents
    LIKE 'document_url'
  `);

  if (!documentUrlColumn.length) {
    await pool.execute(`
      ALTER TABLE recruitment_onboarding_documents
      ADD COLUMN document_url VARCHAR(2048) NULL AFTER is_required
    `);
  }

  // --------------------------------------------------
  // 8. Keep Existing Timestamp Columns Compatible
  // --------------------------------------------------
  // Important:
  // CREATE TABLE IF NOT EXISTS does not modify existing tables.

  const tablesWithUpdatedAt = [
    "recruitment_jobs",
    "recruitment_candidates",
    "recruitment_interviews",
    "recruitment_onboarding",
  ];

  for (const table of tablesWithUpdatedAt) {
    await pool.execute(`
      ALTER TABLE ${table}
        MODIFY created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        MODIFY updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
          ON UPDATE CURRENT_TIMESTAMP
    `);
  }

  const tablesWithCreatedAtOnly = [
    "recruitment_onboarding_tasks",
    "recruitment_onboarding_documents",
  ];

  for (const table of tablesWithCreatedAtOnly) {
    await pool.execute(`
      ALTER TABLE ${table}
        MODIFY created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    `);
  }

  console.log("Recruitment schema initialized successfully.");
};

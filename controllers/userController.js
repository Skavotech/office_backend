import bcrypt from "bcryptjs";
import pool from "../config/db.js";

/*
|--------------------------------------------------------------------------
| CREATE HR / EMPLOYEE
|--------------------------------------------------------------------------
*/

export const createUser = async (req, res) => {
  try {
    const {
      name,
      employeeId,
      username,
      email,
      password,
      role,
      department,
      designation,
      phone,
      address,
      emergencyContact,
      joiningDate,
      employmentStatus,
      isTeamLead,
    } = req.body;

    /*
    |--------------------------------------------------------------------------
    | Required fields
    |--------------------------------------------------------------------------
    */

    if (!name || !username || !password || !role) {
      return res.status(400).json({
        success: false,
        message:
          "Name, username, password and role are required",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Only HR and Employee can be created from Admin panel
    |--------------------------------------------------------------------------
    */

    if (!["hr", "employee"].includes(role)) {
      return res.status(400).json({
        success: false,
        message:
          "Only HR and Employee accounts can be created",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Employee requires department
    |--------------------------------------------------------------------------
    */

    if (role === "employee" && !department) {
      return res.status(400).json({
        success: false,
        message:
          "Department is required for an employee",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Validate department
    |--------------------------------------------------------------------------
    */

    const allowedDepartments = [
      "sales",
      "marketing",
      "developer",
      "tester",
      "designer",
    ];

    if (
      role === "employee" &&
      !allowedDepartments.includes(department)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid department",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Check username
    |--------------------------------------------------------------------------
    */

    const normalizedUsername = username
      .trim()
      .toLowerCase();

    const [existingUsername] = await pool.execute(
      `
      SELECT id
      FROM users
      WHERE username = ?
      LIMIT 1
      `,
      [normalizedUsername]
    );

    if (existingUsername.length > 0) {
      return res.status(409).json({
        success: false,
        message: "Username already exists",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Check email
    |--------------------------------------------------------------------------
    */

    let normalizedEmail = null;

    if (email) {
      normalizedEmail = email
        .trim()
        .toLowerCase();

      const [existingEmail] = await pool.execute(
        `
        SELECT id
        FROM users
        WHERE email = ?
        LIMIT 1
        `,
        [normalizedEmail]
      );

      if (existingEmail.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Email already exists",
        });
      }
    }

    /*
    |--------------------------------------------------------------------------
    | Check employee ID
    |--------------------------------------------------------------------------
    */

    if (employeeId) {
      const [existingEmployeeId] =
        await pool.execute(
          `
          SELECT id
          FROM users
          WHERE employee_id = ?
          LIMIT 1
          `,
          [employeeId]
        );

      if (existingEmployeeId.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Employee ID already exists",
        });
      }
    }

    /*
    |--------------------------------------------------------------------------
    | Hash temporary password
    |--------------------------------------------------------------------------
    */

    const hashedPassword = await bcrypt.hash(
      password,
      12
    );

    /*
    |--------------------------------------------------------------------------
    | Insert user
    |--------------------------------------------------------------------------
    */

    const shouldBeTeamLead =
      role === "employee" &&
      isTeamLead === true &&
      (employmentStatus || "active").toLowerCase() !== "inactive";
    const connection = await pool.getConnection();
    let result;

    try {
      await connection.beginTransaction();

      if (shouldBeTeamLead) {
        await connection.execute(
          `
          UPDATE users
          SET is_team_lead = FALSE
          WHERE role = 'employee' AND department = ?
          `,
          [department]
        );
      }

      [result] = await connection.execute(
        `
        INSERT INTO users (
          employee_id,
          name,
          username,
          email,
          password,
          role,
          department,
          is_team_lead,
          designation,
          phone,
          address,
          emergency_contact,
          joining_date,
          employment_status,
          is_active,
          must_change_password
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, TRUE)
        `,
        [
          employeeId || null,
          name.trim(),
          normalizedUsername,
          normalizedEmail,
          hashedPassword,
          role,
          role === "employee" ? department : null,
          shouldBeTeamLead,
          designation || null,
          phone || null,
          address || null,
          emergencyContact || null,
          joiningDate || null,
          employmentStatus || "active",
        ]
      );

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    /*
    |--------------------------------------------------------------------------
    | Response
    |--------------------------------------------------------------------------
    */

    return res.status(201).json({
      success: true,
      message:
        role === "employee"
          ? "Employee created successfully"
          : "HR account created successfully",

      user: {
        id: result.insertId,
        employeeId: employeeId || null,
        name: name.trim(),
        username: normalizedUsername,
        email: normalizedEmail,
        role,
        department:
          role === "employee"
            ? department
            : null,
        designation: designation || null,
        phone: phone || null,
        address: address || null,
        emergencyContact: emergencyContact || null,
        joiningDate: joiningDate || null,
        employmentStatus:
          employmentStatus || "active",
        isTeamLead: shouldBeTeamLead,
        mustChangePassword: true,
      },
    });
  } catch (error) {
    console.error("Create user error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create user",
    });
  }
};

/*
|--------------------------------------------------------------------------
| GET ALL USERS
|--------------------------------------------------------------------------
*/

export const getUsers = async (req, res) => {
  try {
    const { role } = req.query;
    const allowedRoles = ["admin", "hr", "employee"];

    if (role && !allowedRoles.includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Invalid role filter",
      });
    }

    const [rows] = await pool.execute(
      `
      SELECT
        id,
        employee_id,
        name,
        username,
        email,
        role,
        department,
        is_team_lead,
        designation,
        phone,
        address,
        emergency_contact,
        joining_date,
        employment_status,
        is_active,
        must_change_password,
        last_login,
        created_at
      FROM users
      ${role ? "WHERE role = ?" : ""}
      ORDER BY created_at DESC
      `,
      role ? [role] : []
    );

    return res.status(200).json({
      success: true,
      count: rows.length,
      users: rows,
    });
  } catch (error) {
    console.error("Get users error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch users",
    });
  }
};

/*
|--------------------------------------------------------------------------
| GET USER BY ID
|--------------------------------------------------------------------------
*/

export const getUserById = async (req, res) => {
  try {
    const { id } = req.params;

    const [rows] = await pool.execute(
      `
      SELECT
        id,
        employee_id,
        name,
        username,
        email,
        role,
        department,
        is_team_lead,
        designation,
        phone,
        address,
        emergency_contact,
        joining_date,
        employment_status,
        is_active,
        must_change_password,
        last_login,
        created_at,
        updated_at
      FROM users
      WHERE id = ?
      LIMIT 1
      `,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      user: rows[0],
    });
  } catch (error) {
    console.error("Get user error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch user",
    });
  }
};

/*
|--------------------------------------------------------------------------
| UPDATE USER
|--------------------------------------------------------------------------
*/

export const updateUser = async (req, res) => {
  try {
    const { id } = req.params;

    const {
      employeeId,
      name,
      email,
      department,
      designation,
      phone,
      address,
      emergencyContact,
      joiningDate,
      employmentStatus,
      isActive,
      isTeamLead,
    } = req.body;

    const [existing] = await pool.execute(
      `
      SELECT id, role, is_team_lead, is_active
      FROM users
      WHERE id = ?
      LIMIT 1
      `,
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const user = existing[0];

    const normalizedEmail = email
      ? email.trim().toLowerCase()
      : null;

    if (normalizedEmail) {
      const [duplicateEmail] = await pool.execute(
        `
        SELECT id
        FROM users
        WHERE email = ? AND id <> ?
        LIMIT 1
        `,
        [normalizedEmail, id]
      );

      if (duplicateEmail.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Email already exists",
        });
      }
    }

    if (employeeId) {
      const [duplicateEmployeeId] = await pool.execute(
        `
        SELECT id
        FROM users
        WHERE employee_id = ? AND id <> ?
        LIMIT 1
        `,
        [employeeId, id]
      );

      if (duplicateEmployeeId.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Employee ID already exists",
        });
      }
    }

    /*
    |--------------------------------------------------------------------------
    | Do not allow department for HR/Admin
    |--------------------------------------------------------------------------
    */

    const finalDepartment =
      user.role === "employee"
        ? department || null
        : null;
    const finalIsActive =
      isActive !== undefined ? Boolean(isActive) : Boolean(user.is_active);
    const finalIsTeamLead =
      user.role === "employee" &&
      (isTeamLead !== undefined
        ? isTeamLead === true
        : Boolean(user.is_team_lead)) &&
      finalIsActive;
    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      if (finalIsTeamLead && finalDepartment) {
        await connection.execute(
          `
          UPDATE users
          SET is_team_lead = FALSE
          WHERE role = 'employee'
            AND department = ?
            AND id <> ?
          `,
          [finalDepartment, id]
        );
      }

      await connection.execute(
        `
        UPDATE users
        SET
          employee_id = ?,
          name = ?,
          email = ?,
          department = ?,
          is_team_lead = ?,
          designation = ?,
          phone = ?,
          address = ?,
          emergency_contact = ?,
          joining_date = ?,
          employment_status = ?,
          is_active = ?
        WHERE id = ?
        `,
        [
          employeeId || null,
          name,
          normalizedEmail,
          finalDepartment,
          finalIsTeamLead,
          designation || null,
          phone || null,
          address || null,
          emergencyContact || null,
          joiningDate || null,
          employmentStatus || "active",
          finalIsActive,
          id,
        ]
      );

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    return res.status(200).json({
      success: true,
      message: "User updated successfully",
    });
  } catch (error) {
    console.error("Update user error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update user",
    });
  }
};

/*
|--------------------------------------------------------------------------
| DEACTIVATE USER
|--------------------------------------------------------------------------
*/

export const deactivateUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (Number(id) === Number(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account",
      });
    }

    const [result] = await pool.execute(
      `
      UPDATE users
      SET is_active = FALSE, is_team_lead = FALSE, employment_status = 'inactive'
      WHERE id = ? AND role = 'employee'
      `,
      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        success: false,
        message: "Employee not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "User deactivated successfully",
    });
  } catch (error) {
    console.error(
      "Deactivate user error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Unable to deactivate user",
    });
  }
};

/*
|--------------------------------------------------------------------------
| RESET USER PASSWORD
|--------------------------------------------------------------------------
|
| Admin can generate/set a new temporary password.
| User must change it during next login.
|
*/

export const activateUser = async (req, res) => {
  try {
    const [result] = await pool.execute(
      `
      UPDATE users
      SET is_active = TRUE, employment_status = 'active'
      WHERE id = ? AND role = 'employee'
      `,
      [req.params.id]
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute(
        "SELECT id FROM users WHERE id = ? AND role = 'employee'",
        [req.params.id]
      );
      if (!rows.length) {
        return res.status(404).json({
          success: false,
          message: "Employee not found",
        });
      }
    }
    return res.status(200).json({
      success: true,
      message: "Employee account activated successfully",
    });
  } catch (error) {
    console.error("Activate user error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to activate employee",
    });
  }
};

export const deleteUser = async (req, res) => {
  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [users] = await connection.execute(
      "SELECT id, is_active FROM users WHERE id = ? AND role = 'employee' FOR UPDATE",
      [req.params.id]
    );
    if (!users.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({
        success: false,
        message: "Employee not found",
      });
    }
    if (Number(users[0].id) === Number(req.user.id)) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({
        success: false,
        message: "You cannot delete your own account",
      });
    }
    if (Boolean(users[0].is_active)) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(409).json({
        success: false,
        message: "Deactivate the employee before permanently deleting the account",
      });
    }

    const userId = users[0].id;
    await connection.execute(
      "DELETE FROM attendance_leave_deductions WHERE user_id = ?",
      [userId]
    );
    await connection.execute(
      "DELETE FROM attendance_corrections WHERE user_id = ?",
      [userId]
    );
    await connection.execute(
      "DELETE FROM attendance_records WHERE user_id = ?",
      [userId]
    );
    await connection.execute(
      "DELETE FROM leave_requests WHERE user_id = ?",
      [userId]
    );
    await connection.execute(
      "DELETE FROM leave_balances WHERE user_id = ?",
      [userId]
    );
    await connection.execute(
      "UPDATE recruitment_onboarding SET employee_user_id = NULL WHERE employee_user_id = ?",
      [userId]
    );
    await connection.execute("DELETE FROM users WHERE id = ?", [userId]);
    await connection.commit();
    transactionStarted = false;

    return res.status(200).json({
      success: true,
      message: "Employee account and associated attendance and leave records permanently deleted",
    });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    console.error("Delete employee error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to permanently delete employee",
    });
  } finally {
    connection?.release();
  }
};

export const resetUserPassword = async (
  req,
  res
) => {
  try {
    const { id } = req.params;
    const { temporaryPassword } = req.body;

    if (!temporaryPassword) {
      return res.status(400).json({
        success: false,
        message: "Temporary password is required",
      });
    }

    if (temporaryPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message:
          "Temporary password must be at least 8 characters",
      });
    }

    const [existing] = await pool.execute(
      `
      SELECT id
      FROM users
      WHERE id = ?
      LIMIT 1
      `,
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const hashedPassword = await bcrypt.hash(
      temporaryPassword,
      12
    );

    await pool.execute(
      `
      UPDATE users
      SET
        password = ?,
        must_change_password = TRUE
      WHERE id = ?
      `,
      [hashedPassword, id]
    );

    return res.status(200).json({
      success: true,
      message:
        "Password reset successfully. User must change it during next login.",
    });
  } catch (error) {
    console.error(
      "Reset password error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Unable to reset password",
    });
  }
};

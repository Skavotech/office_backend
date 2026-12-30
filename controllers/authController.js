import bcrypt from "bcryptjs";
import pool from "../config/db.js";
import { generateToken } from "../utils/token.js";

/*
|--------------------------------------------------------------------------
| LOGIN
|--------------------------------------------------------------------------
*/

export const login = async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({
        success: false,
        message: "Username and password are required",
      });
    }

    const normalizedUsername = username
      .trim()
      .toLowerCase();

    /*
    |--------------------------------------------------------------------------
    | Find user
    |--------------------------------------------------------------------------
    */

    const [rows] = await pool.execute(
      `
      SELECT
        id,
        employee_id,
        name,
        username,
        email,
        password,
        role,
        department,
        designation,
        phone,
        joining_date,
        employment_status,
        is_active,
        must_change_password,
        last_login
      FROM users
      WHERE username = ?
      LIMIT 1
      `,
      [normalizedUsername]
    );
    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: "Invalid username or password",
      });
    }

    const user = rows[0];
    
    /*
    |--------------------------------------------------------------------------
    | Check active account
    |--------------------------------------------------------------------------
    */

    if (!user.is_active) {
      return res.status(403).json({
        success: false,
        message:
          "Your account is inactive. Please contact the administrator.",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Compare password
    |--------------------------------------------------------------------------
    */

    const passwordMatched = await bcrypt.compare(
      password,
      user.password
    );

    if (!passwordMatched) {
      return res.status(401).json({
        success: false,
        message: "Invalid username or password",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Update last login
    |--------------------------------------------------------------------------
    */

    await pool.execute(
      `
      UPDATE users
      SET last_login = NOW()
      WHERE id = ?
      `,
      [user.id]
    );

    /*
    |--------------------------------------------------------------------------
    | Generate JWT
    |--------------------------------------------------------------------------
    */

    const token = generateToken(user);

    /*
    |--------------------------------------------------------------------------
    | Remove password from response
    |--------------------------------------------------------------------------
    */

    delete user.password;

    /*
    |--------------------------------------------------------------------------
    | Response
    |--------------------------------------------------------------------------
    */

    return res.status(200).json({
      success: true,
      message: "Login successful",

      token,

      mustChangePassword:
        Boolean(user.must_change_password),

      user: {
        id: user.id,
        employeeId: user.employee_id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role,
        department: user.department,
        designation: user.designation,
        phone: user.phone,
        joiningDate: user.joining_date,
        employmentStatus: user.employment_status,
        lastLogin: user.last_login,
      },
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error during login",
    });
  }
};

/*
|--------------------------------------------------------------------------
| GET CURRENT USER
|--------------------------------------------------------------------------
*/

export const getMe = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,

      user: {
        id: req.user.id,
        employeeId: req.user.employee_id,
        name: req.user.name,
        username: req.user.username,
        email: req.user.email,
        role: req.user.role,
        department: req.user.department,
        designation: req.user.designation,
        phone: req.user.phone,
        joiningDate: req.user.joining_date,
        employmentStatus: req.user.employment_status,
        mustChangePassword:
          Boolean(req.user.must_change_password),
        lastLogin: req.user.last_login,
      },
    });
  } catch (error) {
    console.error("Get me error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get user information",
    });
  }
};

/*
|--------------------------------------------------------------------------
| CHANGE PASSWORD
|--------------------------------------------------------------------------
*/

export const changePassword = async (req, res) => {
  try {
    const {
      currentPassword,
      newPassword,
      confirmPassword,
    } = req.body;

    /*
    |--------------------------------------------------------------------------
    | Validation
    |--------------------------------------------------------------------------
    */

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message:
          "Current password, new password and confirmation are required",
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message:
          "New password must be at least 8 characters",
      });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message:
          "New password and confirm password do not match",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Get current user's password
    |--------------------------------------------------------------------------
    */

    const [rows] = await pool.execute(
      `
      SELECT id, password
      FROM users
      WHERE id = ?
      LIMIT 1
      `,
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const user = rows[0];

    /*
    |--------------------------------------------------------------------------
    | Verify current password
    |--------------------------------------------------------------------------
    */

    const currentPasswordMatched =
      await bcrypt.compare(
        currentPassword,
        user.password
      );

    if (!currentPasswordMatched) {
      return res.status(400).json({
        success: false,
        message: "Current password is incorrect",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Prevent same password
    |--------------------------------------------------------------------------
    */

    const samePassword = await bcrypt.compare(
      newPassword,
      user.password
    );

    if (samePassword) {
      return res.status(400).json({
        success: false,
        message:
          "New password must be different from the current password",
      });
    }

    /*
    |--------------------------------------------------------------------------
    | Hash new password
    |--------------------------------------------------------------------------
    */

    const hashedPassword = await bcrypt.hash(
      newPassword,
      12
    );

    /*
    |--------------------------------------------------------------------------
    | Update password
    |--------------------------------------------------------------------------
    */

    await pool.execute(
      `
      UPDATE users
      SET
        password = ?,
        must_change_password = FALSE
      WHERE id = ?
      `,
      [hashedPassword, req.user.id]
    );

    return res.status(200).json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error) {
    console.error("Change password error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to change password",
    });
  }
};

/*
|--------------------------------------------------------------------------
| LOGOUT
|--------------------------------------------------------------------------
|
| JWT is stateless, so the actual token is removed from the frontend.
| This endpoint is useful for logging/extension later.
|
*/

export const logout = async (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      message: "Logout successful",
    });
  } catch (error) {
    console.error("Logout error:", error);

    return res.status(500).json({
      success: false,
      message: "Logout failed",
    });
  }
};

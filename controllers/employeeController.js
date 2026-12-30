import pool from "../config/db.js";

export const getEmployeeProfile = async (req, res) => {
  try {
    const employee = req.user;
    const [teamLeads] = await pool.execute(
      `
      SELECT id, name, designation
      FROM users
      WHERE role = 'employee'
        AND is_active = TRUE
        AND is_team_lead = TRUE
        AND department = ?
      ORDER BY id ASC
      LIMIT 1
      `,
      [employee.department]
    );
    const teamLead = teamLeads[0] || null;

    return res.status(200).json({
      success: true,
      employee: {
        id: employee.id,
        employeeId: employee.employee_id,
        name: employee.name,
        username: employee.username,
        email: employee.email,
        role: employee.role,
        department: employee.department,
        designation: employee.designation,
        teamLead: teamLead
          ? {
              id: teamLead.id,
              name: teamLead.name,
              designation: teamLead.designation,
            }
          : null,
        phone: employee.phone,
        address: employee.address,
        emergencyContact: employee.emergency_contact,
        joiningDate: employee.joining_date,
        employmentStatus: employee.employment_status,
        mustChangePassword: Boolean(
          employee.must_change_password
        ),
        lastLogin: employee.last_login,
      },
    });
  } catch (error) {
    console.error("Get employee profile error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get employee profile",
    });
  }
};

export const getCoworkers = async (req, res) => {
  try {
    const [rows] = await pool.execute(
      `
      SELECT
        id,
        employee_id AS employeeId,
        name,
        department,
        designation,
        phone
      FROM users
      WHERE role = 'employee'
        AND is_active = TRUE
        AND id <> ?
      ORDER BY name ASC
      `,
      [req.user.id]
    );

    return res.status(200).json({
      success: true,
      count: rows.length,
      coworkers: rows.map((coworker) => ({
        id: coworker.id,
        employeeId: coworker.employeeId || "",
        name: coworker.name,
        department: coworker.department || "",
        designation: coworker.designation || "",
        phone: coworker.phone || "",
      })),
    });
  } catch (error) {
    console.error("Get coworker directory error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load coworker directory",
    });
  }
};

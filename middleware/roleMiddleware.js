export const adminOnly = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (req.user.role !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Admin access required",
    });
  }

  next();
};

export const employeeOnly = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (req.user.role !== "employee") {
    return res.status(403).json({
      success: false,
      message: "Employee access required",
    });
  }

  next();
};

export const attendanceManagerOnly = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (!["admin", "hr"].includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: "Admin or HR access required",
    });
  }

  next();
};

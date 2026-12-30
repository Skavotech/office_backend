import { networkInterfaces } from "node:os";

const isProduction = process.env.NODE_ENV === "production";

const getLocalOrigins = () => [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  ...Object.values(networkInterfaces())
    .flatMap((addresses) => addresses || [])
    .filter((address) => !address.internal && address.family === "IPv4")
    .map((address) => `http://${address.address}:5173`),
];

export const getAllowedOrigins = () => {
  const configuredOrigins = process.env.CORS_ORIGINS
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (isProduction) {
    if (configuredOrigins?.length) {
      return configuredOrigins;
    }
    throw new Error("CORS_ORIGINS must be configured in production.");
  }

  return [...new Set([...getLocalOrigins(), ...(configuredOrigins || [])])];
};

export const validateEnvironment = () => {
  const requiredVariables = [
    "DB_HOST",
    "DB_USER",
    "DB_NAME",
    "JWT_SECRET",
  ];
  if (isProduction) {
    requiredVariables.push("DB_PASSWORD");
  }
  const missingVariables = requiredVariables.filter(
    (name) => !process.env[name]?.trim()
  );

  if (missingVariables.length) {
    throw new Error(
      `Required environment variables are missing: ${missingVariables.join(", ")}`
    );
  }

  if (isProduction && process.env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters in production.");
  }

  if (isProduction) {
    for (const origin of getAllowedOrigins()) {
      let parsedOrigin;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        throw new Error("Every CORS_ORIGINS entry must be a valid origin URL.");
      }
      if (parsedOrigin.protocol !== "https:" || parsedOrigin.origin !== origin) {
        throw new Error(
          "Production CORS_ORIGINS must contain HTTPS origins without paths."
        );
      }
    }
  }

  const port = Number(process.env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port number.");
  }

  if (process.env.DB_PORT?.trim()) {
    const databasePort = Number(process.env.DB_PORT);
    if (
      !Number.isInteger(databasePort) ||
      databasePort < 1 ||
      databasePort > 65535
    ) {
      throw new Error("DB_PORT must be a valid TCP port number.");
    }
  }

  getAllowedOrigins();
};

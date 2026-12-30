import express from "express";
import {
  completeRecruitmentOnboarding,
  createRecruitmentCandidate,
  createRecruitmentInterview,
  createRecruitmentJob,
  createRecruitmentOnboarding,
  downloadOnboardingDocument,
  deleteRecruitmentCandidate,
  deleteRecruitmentJob,
  getRecruitmentWorkspace,
  reviewOnboardingDocument,
  saveOnboardingDocumentLink,
  updateOnboardingTask,
  updateRecruitmentCandidate,
  updateRecruitmentInterview,
  updateRecruitmentJob,
} from "../controllers/recruitmentController.js";
import { protect } from "../middleware/authMiddleware.js";
import { attendanceManagerOnly } from "../middleware/roleMiddleware.js";

const router = express.Router();

router.use(protect, attendanceManagerOnly);

router.get("/", getRecruitmentWorkspace);
router.post("/jobs", createRecruitmentJob);
router.patch("/jobs/:jobId", updateRecruitmentJob);
router.delete("/jobs/:jobId", deleteRecruitmentJob);
router.post("/candidates", createRecruitmentCandidate);
router.patch("/candidates/:candidateId", updateRecruitmentCandidate);
router.delete("/candidates/:candidateId", deleteRecruitmentCandidate);
router.post("/interviews", createRecruitmentInterview);
router.patch("/interviews/:interviewId", updateRecruitmentInterview);
router.post("/onboarding", createRecruitmentOnboarding);
router.patch("/onboarding/tasks/:taskId", updateOnboardingTask);
router.patch(
  "/onboarding/documents/:documentId/link",
  saveOnboardingDocumentLink
);
router.patch(
  "/onboarding/documents/:documentId/review",
  reviewOnboardingDocument
);
router.get(
  "/onboarding/documents/:documentId/download",
  downloadOnboardingDocument
);
router.post(
  "/onboarding/:onboardingId/complete",
  completeRecruitmentOnboarding
);

export default router;

-- The platform reads a submission's answers, to hash what a check of the checklist is given on (platform
-- template 0045, work.checklist_content_hash). Nothing else of an answer, and nothing it writes.
DO $reads$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_rw') THEN
    GRANT SELECT ("submissionId", "questionId", answer, score) ON controls.submission_answer TO platform_rw;
  END IF;
END
$reads$;

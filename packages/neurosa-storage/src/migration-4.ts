// Keep migration literals independent of future domain changes.
const common = `
 brainId TEXT NOT NULL REFERENCES brains(brain_id),
 projectId TEXT NOT NULL CHECK(length(trim(projectId))>0),
 subjectId TEXT NOT NULL CHECK(length(trim(subjectId))>0),
 actorId TEXT NOT NULL CHECK(length(trim(actorId))>0),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 validFrom TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 ledgerEventId TEXT NOT NULL UNIQUE REFERENCES ledger_events(event_id)`;
const owner =
  "FOREIGN KEY(brainId,projectId,subjectId) REFERENCES memory_subjects(brainId,projectId,subjectId)";
export const MIGRATION_4_SQL = `
CREATE TABLE memory_subjects(
 ${common},
 subjectType TEXT NOT NULL CHECK(subjectType IN ('COMPANY','PERSON','PROJECT','TASK','AGENT','SYSTEM','OTHER')),
 displayName TEXT NOT NULL,
 PRIMARY KEY(brainId,projectId,subjectId)
) STRICT;
CREATE TABLE memory_subject_aliases(
 ${common},
 alias TEXT NOT NULL CHECK(length(trim(alias))>0),
 PRIMARY KEY(brainId,projectId,alias), ${owner}
) STRICT;
CREATE TABLE memory_fact_lifecycle(
 ${common},
 factId TEXT NOT NULL,
 documentId TEXT NOT NULL,
 documentRevision INTEGER NOT NULL,
 contentHash TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('UNKNOWN','OPEN','CLOSED','EXCLUDED','SUPERSEDED')),
 validUntil TEXT,
 supersededBy TEXT,
 PRIMARY KEY(brainId,projectId,factId),
 UNIQUE(brainId,projectId,subjectId,factId),
 UNIQUE(brainId,projectId,documentId,documentRevision),
 CHECK((status='SUPERSEDED')=(supersededBy IS NOT NULL)),
 CHECK(supersededBy IS NULL OR supersededBy<>factId),
 CHECK((status IN ('CLOSED','EXCLUDED','SUPERSEDED'))=(validUntil IS NOT NULL)),
 FOREIGN KEY(documentId,documentRevision) REFERENCES document_revisions(document_id,revision) ON DELETE RESTRICT,
 FOREIGN KEY(brainId,projectId,subjectId,supersededBy) REFERENCES memory_fact_lifecycle(brainId,projectId,subjectId,factId),
 ${owner}
) STRICT;
CREATE INDEX lifecycle_subject_status ON memory_fact_lifecycle(brainId,projectId,subjectId,status);
CREATE TABLE memory_subject_restrictions(
 ${common},
 scope TEXT NOT NULL CHECK(scope IN ('ALL_ACTIONS','OUTREACH','FOLLOW_UP','EMAIL','CALL','TASK_CREATION')),
 status TEXT NOT NULL CHECK(status='EXCLUDED'),
 permanent INTEGER NOT NULL CHECK(permanent=1),
 expiresAt TEXT CHECK(expiresAt IS NULL),
 PRIMARY KEY(brainId,projectId,subjectId,scope), ${owner}
) STRICT;
`;

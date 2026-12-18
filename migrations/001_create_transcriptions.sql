-- Transcriptions: one row per recording session (or manual entry).
CREATE TABLE transcriptions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title        text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  text         text        NOT NULL DEFAULT '',
  language     text        NOT NULL DEFAULT 'hi',
  provider     text        NOT NULL DEFAULT 'manual',
  model        text,
  duration_ms  integer     NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX transcriptions_created_at_idx ON transcriptions (created_at DESC);

-- Segments: the raw, time-stamped utterances the speech engine returned.
-- They are kept as recognised; edits go to transcriptions.text.
CREATE TABLE transcription_segments (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  transcription_id  uuid    NOT NULL REFERENCES transcriptions (id) ON DELETE CASCADE,
  position          integer NOT NULL,
  text              text    NOT NULL,
  start_ms          integer NOT NULL DEFAULT 0,
  end_ms            integer NOT NULL DEFAULT 0,
  language          text,
  UNIQUE (transcription_id, position)
);

-- Keep updated_at honest without relying on the application.
CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER transcriptions_set_updated_at
  BEFORE UPDATE ON transcriptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

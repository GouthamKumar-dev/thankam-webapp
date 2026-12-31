-- Additive migration restoring schema parity for Quotation.customerEmail
-- without altering existing customerEmail data or custom foreign-key constraints.
DO $$
DECLARE
  col_type TEXT;
  col_nullable TEXT;
BEGIN
  SELECT data_type, is_nullable
    INTO col_type, col_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'Quotation'
    AND column_name = 'customerEmail';

  IF col_type IS NULL THEN
    ALTER TABLE "Quotation" ADD COLUMN "customerEmail" TEXT;
  ELSIF col_type <> 'text' OR col_nullable <> 'YES' THEN
    RAISE EXCEPTION 'Incompatible existing Quotation.customerEmail column definition (data_type=%, is_nullable=%)', col_type, col_nullable;
  END IF;
END $$;

-- Contrôle d'une base restaurée. Lecture seule ; échoue au premier défaut.
--   psql -v ON_ERROR_STOP=1 -f ops/backup/assertions.sql
DO $$
DECLARE
  broken bigint;
BEGIN
  -- La première entrée, et elle seule, n'a pas de prédécesseur.
  SELECT count(*) INTO broken FROM public.audit_log WHERE prev_hash IS NULL;
  IF broken > 1 OR (broken = 0 AND EXISTS (SELECT 1 FROM public.audit_log)) THEN
    RAISE EXCEPTION 'journal d''audit : % entrée(s) sans prédécesseur', broken;
  END IF;

  SELECT count(*) INTO broken
    FROM (
      SELECT prev_hash, lag(entry_hash) OVER (ORDER BY id) AS previous
        FROM public.audit_log
    ) AS chain
   WHERE prev_hash IS DISTINCT FROM previous;
  IF broken > 0 THEN
    RAISE EXCEPTION 'journal d''audit : % maillon(s) rompu(s)', broken;
  END IF;

  SELECT count(*) INTO broken
    FROM public.audit_log AS entry
   WHERE entry.entry_hash <> public.audit_entry_hash(entry);
  IF broken > 0 THEN
    RAISE EXCEPTION 'journal d''audit : % entrée(s) altérée(s)', broken;
  END IF;

  -- « user » est un mot réservé : toujours entre guillemets.
  SELECT count(*) INTO broken
    FROM public.user_role AS role
   WHERE NOT EXISTS (SELECT 1 FROM public."user" AS account WHERE account.id = role.user_id);
  IF broken > 0 THEN
    RAISE EXCEPTION 'rôles sans compte : %', broken;
  END IF;
END $$;

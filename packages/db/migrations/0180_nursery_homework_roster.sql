-- Recovery: restore the pre-0180 snapshot. This read-only bridge changes no stored rows.
CREATE FUNCTION app.nursery_homework_roster(lid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE answers jsonb; assignment lms_lessons%ROWTYPE; roster jsonb;
BEGIN
  -- Reuse the same active account, LMS permission and lesson scope checks as answer review.
  answers:=app.nursery_homework('list',lid);
  SELECT * INTO STRICT assignment FROM lms_lessons
    WHERE organization_id=app.org_id() AND id=lid AND deleted_at IS NULL;
  IF NOT assignment.published THEN
    RETURN jsonb_build_object('published',false,'items',answers->'items');
  END IF;
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('studentId',s.id,'studentName',s.name,
      'status',coalesce(a.status,'not_submitted'),'submittedAt',a."submittedAt",
      'late',coalesce(a.late,false))
    ORDER BY s.name,s.id
  ),'[]'::jsonb) INTO roster
  FROM students s
  LEFT JOIN jsonb_to_recordset(answers->'items')
    AS a("studentId" uuid,status text,"submittedAt" timestamptz,late boolean) ON a."studentId"=s.id
  WHERE s.organization_id=app.org_id() AND s.branch_id=assignment.branch_id
    AND s.class_id=assignment.class_id AND s.status='active' AND s.deleted_at IS NULL;
  RETURN jsonb_build_object('published',true,'items',roster);
END $$;
REVOKE ALL ON FUNCTION app.nursery_homework_roster(uuid) FROM PUBLIC,app_user,app_readonly;
GRANT EXECUTE ON FUNCTION app.nursery_homework_roster(uuid) TO app_user;

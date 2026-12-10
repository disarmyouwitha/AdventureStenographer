"""Invalidate downstream interpretations while retaining original citations."""


def flag_source(db, campaign_id, session_id, segment_ids=()):
    known = db.execute("SELECT 1 FROM world_sessions WHERE campaign_id=? AND id=?", (campaign_id, session_id)).fetchone()
    if known is None:
        return
    db.execute("UPDATE world_campaigns SET revision=revision+1 WHERE id=?", (campaign_id,))
    params = (campaign_id, session_id)
    restriction = ""
    if segment_ids:
        restriction = " AND segment_id IN (" + ", ".join("?" for _ in segment_ids) + ")"
        params += tuple(segment_ids)
    matches = "WHERE campaign_id=? AND session_id=? AND segment_id IS NOT NULL" + restriction
    db.execute("UPDATE world_evidence SET needs_review=1 " + matches, params)
    for kind, table, revision in (
        ("event", "world_events", " AND owner_revision=" + "world_events.revision"),
        ("assertion", "world_assertions", " AND owner_revision=" + "world_assertions.revision"),
        ("proposal", "world_proposals", ""),
    ):
        db.execute(f"""UPDATE {table} SET needs_review=1 WHERE campaign_id=? AND EXISTS (
                      SELECT 1 FROM world_evidence {matches} AND owner_kind=? AND owner_id={table}.id{revision}
                      )""", (campaign_id, *params, kind))

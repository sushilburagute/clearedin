import { CATEGORY_IDS, type PublicStatus } from '@clearedin/contracts';
import { CATEGORY_DEFINITION_BY_ID } from '@clearedin/taxonomy';

export function SessionInsights({ status }: { status: PublicStatus }) {
  const rows = status.sessionActivity;
  if (!rows) return null;
  const categories = CATEGORY_IDS.filter((id) => rows[id]);
  const mistakes = categories.reduce((sum, id) => sum + rows[id]!.mistakes, 0);
  return (
    <details className="ci-setup-details">
      <summary>
        This session · {status.sessionHiddenCount}{' '}
        {status.sessionHiddenCount === 1 ? 'hide' : 'hides'} · {mistakes}{' '}
        {mistakes === 1 ? 'correction' : 'corrections'}
      </summary>
      {categories.length > 0 && (
        <dl className="ci-stats">
          {categories.map((id) => {
            const row = rows[id]!;
            return (
              <div key={id}>
                <dt>{CATEGORY_DEFINITION_BY_ID[id].label}</dt>
                <dd>
                  {row.collapses} hidden · {row.mistakes} flagged
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      <p className="ci-muted">
        Counts include repeat hides and use the first matched category. Choose
        Incorrect match under a hidden post to show it and flag the match
        locally. No post text is saved. Counts reset when the browser session
        ends.
      </p>
    </details>
  );
}

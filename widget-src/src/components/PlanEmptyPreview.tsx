/** What the plan looks like before there is one (no valid height yet). */
export function PlanEmptyPreview() {
  return (
    <div className="plan-empty-preview">
      <p className="plan-empty-intro">
        <strong>Here's what your plan will look like.</strong> Real suggestions appear once you fill in your details.
      </p>
      <div className="stats-grid plan-empty-stats">
        {['BMI', 'Waist-to-height', 'Ideal body weight', 'Protein target'].map(label => (
          <div key={label} className="stat-card stat-card--awaiting">
            <span className="stat-label">{label}</span>
            <span className="stat-value">—</span>
            <span className="stat-status">Awaiting</span>
          </div>
        ))}
      </div>
      <div className="plan-empty-example">
        <span className="plan-empty-example-label">Example suggestion</span>
        <div className="suggestion-card priority-low plan-empty-example-card">
          <div className="suggestion-body">
            <h4 className="suggestion-title">Increase potassium-rich foods</h4>
            <p className="suggestion-desc">Aim for 3,500–5,000mg of potassium daily from fruits, vegetables, and legumes. High potassium intake supports healthy blood pressure and cardiovascular function.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

// A count that filters the table below it; the selected one is outlined.
import '../styles/dashboard.css'

export default function CountBox({ icon: I, label, value, sub, tone, on, onClick }: { icon: any; label: any; value: any; sub?: any; tone?: any; on?: boolean; onClick: any }) {
  return (
    <button type="button" className={`kpi cw-box ${on ? 'on' : ''}`} aria-pressed={!!on} onClick={onClick}>
      <span className="row sb"><span className="l">{label}</span><I size={15} className="faint" /></span>
      <span className="v" style={{ color: tone ? `var(--${tone})` : undefined }}>{value}</span>
      {sub && <span className="tiny muted">{sub}</span>}
    </button>
  )
}

import { shortDate } from '../format'
import type { Category, Mail } from '../types'
import { Icon, type IconName } from './Icon'

export interface Action {
  icon: IconName
  label: string
  danger?: boolean
  run: () => void
}

interface Props {
  mails: Mail[]
  categories: Category[]
  emptyText: string
  selected: Set<string>
  /** Stesse azioni per una riga o per tutte quelle selezionate. */
  actionsFor: (mails: Mail[], bulk: boolean) => Action[]
  onSelect: (ids: string[], on: boolean) => void
  onOpen: (mail: Mail) => void
}

export function MailList({ mails, categories, emptyText, selected, actionsFor, onSelect, onOpen }: Props) {
  if (mails.length === 0) return <p className="empty">{emptyText}</p>
  const picked = mails.filter((m) => selected.has(m.id))
  const all = picked.length === mails.length

  return (
    <>
      <div className="bulk" role="group" aria-label="Azioni sulle mail selezionate">
        <label className="pick">
          <input
            type="checkbox"
            checked={all}
            ref={(box) => {
              if (box) box.indeterminate = picked.length > 0 && !all
            }}
            onChange={() => onSelect(mails.map((m) => m.id), !all)}
          />
          <span>{picked.length === 0 ? 'Seleziona tutte' : picked.length === 1 ? '1 selezionata' : `${picked.length} selezionate`}</span>
        </label>
        {picked.length > 0 &&
          actionsFor(picked, true).map((a) => (
            <button key={a.label} className={a.danger ? 'btn danger' : 'btn'} onClick={a.run}>
              <Icon name={a.icon} /> {a.label}
            </button>
          ))}
      </div>
      <ul className="list">
        {mails.map((mail) => {
          const own = categories.filter((c) => mail.categoryIds.includes(c.id))
          return (
            <li key={mail.id} className={selected.has(mail.id) ? 'line picked' : 'line'}>
              <label className="pick">
                <input
                  type="checkbox"
                  aria-label={`Seleziona: ${mail.subject}`}
                  checked={selected.has(mail.id)}
                  onChange={(e) => onSelect([mail.id], e.target.checked)}
                />
              </label>
              <button className={mail.unread ? 'row unread' : 'row'} onClick={() => onOpen(mail)}>
                <span className="row-top">
                  <span className="who">{mail.folder === 'sent' ? `A: ${mail.to}` : mail.from}</span>
                  {mail.unread && <span className="new">Nuova</span>}
                  <time dateTime={mail.date}>{shortDate(mail.date)}</time>
                </span>
                <span className="subject">{mail.subject}</span>
                {(mail.attachments.length > 0 || own.length > 0) && (
                  <span className="row-tags">
                    {mail.attachments.length > 0 && (
                      <span className="tag">
                        <Icon name="clip" />
                        {mail.attachments.length === 1 ? '1 documento' : `${mail.attachments.length} documenti`}
                      </span>
                    )}
                    {own.map((category) => (
                      <span className="tag" key={category.id}>
                        <i className="dot" style={{ background: category.color }} />
                        {category.name}
                      </span>
                    ))}
                  </span>
                )}
              </button>
              <span className="quick">
                {actionsFor([mail], false).map((a) => (
                  <button
                    key={a.label}
                    className={a.danger ? 'danger' : undefined}
                    title={a.label}
                    aria-label={`${a.label}: ${mail.subject}`}
                    onClick={a.run}
                  >
                    <Icon name={a.icon} />
                  </button>
                ))}
              </span>
            </li>
          )
        })}
      </ul>
    </>
  )
}

import { shortDate } from '../format'
import type { Category, Mail } from '../types'
import { Avatar } from './Avatar'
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
  /** Nome della casella di una mail; assente se ce n'è una sola. */
  boxOf?: ((mail: Mail) => string) | undefined
  emptyText: string
  selected: Set<string>
  /** Mostra la casella "Seleziona tutte". */
  selectAll: boolean
  /** Mostra i titoli delle colonne. */
  titles: boolean
  /** Stesse azioni per una riga o per tutte quelle selezionate. */
  actionsFor: (mails: Mail[], bulk: boolean) => Action[]
  onSelect: (ids: string[], on: boolean) => void
  onStar: (mail: Mail) => void
  onOpen: (mail: Mail) => void
}

export function MailList({ mails, categories, boxOf, emptyText, selected, selectAll, titles, actionsFor, onSelect, onStar, onOpen }: Props) {
  if (mails.length === 0) return <p className="empty">{emptyText}</p>
  const picked = mails.filter((m) => selected.has(m.id))
  const all = picked.length === mails.length
  const count = picked.length === 1 ? '1 selezionata' : `${picked.length} selezionate`

  return (
    <>
      {/* Con delle mail scelte la riga serve comunque: ci sono i pulsanti. */}
      {(selectAll || picked.length > 0) && <div className="bulk" role="group" aria-label="Azioni sulle mail selezionate">
        {selectAll ? <label className="pick">
          <input
            type="checkbox"
            checked={all}
            ref={(box) => {
              if (box) box.indeterminate = picked.length > 0 && !all
            }}
            onChange={() => onSelect(mails.map((m) => m.id), !all)}
          />
          <span>{picked.length === 0 ? 'Seleziona tutte' : count}</span>
        </label> : <span className="picked-count">{count}</span>}
        {picked.length > 0 &&
          actionsFor(picked, true).map((a) => (
            <button key={a.label} className={a.danger ? 'btn danger' : 'btn'} onClick={a.run}>
              <Icon name={a.icon} /> {a.label}
            </button>
          ))}
      </div>}
      <div className={boxOf ? 'table many' : 'table'}>
      {/* Stessa struttura delle righe, così ogni titolo sta sopra la sua colonna. */}
      {titles && <div className="line head" aria-hidden="true">
        <span className="pick" />
        <span className="star" />
        <div className="row">
          <span className="avatar" />
          <span className="who">{mails.every((m) => m.folder === 'sent') ? 'Destinatario' : 'Mittente'}</span>
          {boxOf && <span className="box">Casella</span>}
          <span className="content">Contenuto</span>
          <span className="docs">
            <span>
              <span className="words">Documenti </span>allegati
            </span>
          </span>
          <time>Data</time>
        </div>
      </div>}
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
              {mail.folder === 'trash' || mail.folder === 'spam' ? (
                <span className="star" />
              ) : (
                <button
                  className="star"
                  aria-pressed={mail.starred}
                  aria-label={`Stella: ${mail.subject}`}
                  title={mail.starred ? 'Togli la stella' : 'Metti la stella'}
                  onClick={() => onStar(mail)}
                >
                  <Icon name="star" />
                </button>
              )}
              <button className={mail.unread ? 'row unread' : 'row'} onClick={() => onOpen(mail)}>
                {mail.folder === 'sent' ? (
                  <Avatar name={mail.to} address={mail.to.split(',')[0]!.trim()} />
                ) : (
                  <Avatar name={mail.from} address={mail.address} safe={mail.folder !== 'spam'} />
                )}
                <span className="who">{mail.folder === 'sent' ? `A: ${mail.to}` : mail.from}</span>
                {boxOf && <span className="box" title={mail.account}>{boxOf(mail)}</span>}
                <span className="content">
                  {mail.unread && <span className="new">Nuova</span>}
                  {own.map((category) => (
                    <span className="tag" key={category.id} title={category.name}>
                      <i className="dot" style={{ background: category.color }} />
                      <span>{category.name}</span>
                    </span>
                  ))}
                  <span className="subject">{mail.subject}</span>
                </span>
                <span className="docs">
                  {mail.attachments.length > 0 && (
                    <>
                      <Icon name="clip" />
                      <span>
                        {mail.attachments.length}
                        <span className="words"> {mail.attachments.length === 1 ? 'documento' : 'documenti'}</span>
                      </span>
                    </>
                  )}
                </span>
                <time dateTime={mail.date}>{shortDate(mail.date)}</time>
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
      </div>
    </>
  )
}

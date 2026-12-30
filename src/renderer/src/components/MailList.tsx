import { shortDate } from '../format'
import type { Category, Mail } from '../types'
import { Icon } from './Icon'

interface Props {
  mails: Mail[]
  categories: Category[]
  emptyText: string
  onOpen: (mail: Mail) => void
}

export function MailList({ mails, categories, emptyText, onOpen }: Props) {
  if (mails.length === 0) return <p className="empty">{emptyText}</p>

  return (
    <ul className="list">
      {mails.map((mail) => {
        const own = categories.filter((c) => mail.categoryIds.includes(c.id))
        return (
          <li key={mail.id}>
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
          </li>
        )
      })}
    </ul>
  )
}

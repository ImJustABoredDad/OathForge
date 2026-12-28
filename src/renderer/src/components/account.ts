import {
  faCircleUser,
  faCrown,
  faEnvelope,
  faEye,
  faEyeSlash,
  faFire,
  faLock,
  faRightFromBracket,
  faRightToBracket,
  faShieldHalved,
  faUser,
  faUserPlus,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import { ACCOUNT_PAGE, type Account } from '@shared/account'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { openModal, type Modal } from './modal'
import { toast } from './toast'

const iconButton = (icon: IconDefinition, title: string, onClick: () => void): HTMLButtonElement => {
  const btn = h('button', { class: 'icon-btn', type: 'button', title, 'aria-label': title }, fa(icon))
  btn.addEventListener('click', onClick)
  return btn
}

/** The account's picture, or the first letter of its name without one. */
const avatar = (account: Account): HTMLElement =>
  h(
    'span',
    { class: 'account-avatar', 'aria-hidden': 'true' },
    account.avatar ? h('img', { src: account.avatar, alt: '' }) : ([...account.name.trim()][0] ?? '?').toUpperCase()
  )

const rankOf = (account: Account): string =>
  account.level >= 99 ? 'Admin' : account.subscribed ? 'Subscriber' : 'Member'

/** The top of the sidebar: Log In and Create Account as icons, or the account (opens Your Account) with Log Out. */
export function accountSection(): HTMLElement {
  const root = h('div', { class: 'sidebar-account' })
  const draw = (account: Account | null): void => {
    if (!account) {
      root.replaceChildren(
        iconButton(faRightToBracket, 'Log in', logIn),
        iconButton(faUserPlus, 'Create an account', signUp)
      )
      return
    }
    const out = iconButton(faRightFromBracket, 'Log out', () => {
      out.disabled = true
      void window.api.account
        .logout()
        .catch((err) => toast(errorMessage(err), 'error'))
        .finally(() => (out.disabled = false))
    })
    const open = h(
      'button',
      { class: 'sidebar-account-open', type: 'button', title: `Your account (${account.name})` },
      avatar(account),
      h(
        'span',
        { class: 'sidebar-account-text' },
        h('span', { class: 'sidebar-account-name' }, account.name),
        h('span', { class: 'sidebar-account-level' }, rankOf(account))
      )
    )
    open.addEventListener('click', () => showAccount(account))
    root.replaceChildren(open, out)
  }
  draw(null)
  window.api.account.onChange(draw)
  // The remembered account at once; then the website says whether it is still signed in.
  void window.api.account.get().then((account) => {
    draw(account)
    if (account) window.api.account.refresh().catch((err) => console.warn('Account:', errorMessage(err)))
  })
  return root
}

interface Field {
  key: string
  label: string
  icon: IconDefinition
  type?: 'text' | 'email' | 'password'
  max?: number
  placeholder?: string
}

/** A box with an icon in it; a password also gets a button that shows what was typed. */
function inputBox(field: Field): { el: HTMLElement; input: HTMLInputElement } {
  const input = h('input', {
    type: field.type ?? 'text',
    maxlength: String(field.max ?? 200),
    placeholder: field.placeholder ?? '',
    spellcheck: 'false'
  })
  const el = h('div', { class: 'account-input' }, fa(field.icon), input)
  if (field.type === 'password') {
    const eye = h('button', { class: 'account-eye', type: 'button' })
    const show = (on: boolean): void => {
      input.type = on ? 'text' : 'password'
      eye.replaceChildren(fa(on ? faEyeSlash : faEye))
      eye.title = on ? 'Hide the password' : 'Show the password'
      eye.setAttribute('aria-label', eye.title)
    }
    show(false)
    eye.addEventListener('click', () => {
      show(input.type === 'password')
      input.focus()
    })
    el.append(eye)
  }
  return { el, input }
}

/** Log In or Create Account. `submit` gets what was typed; an error it throws is shown and the dialog stays. */
function formModal(options: {
  title: string
  icon: IconDefinition
  heading: string
  text: string
  fields: Field[]
  submit: (values: Record<string, string>) => Promise<void>
  /** The line under the button that opens the other dialog instead. */
  other: { question: string; label: string; open: () => void }
}): void {
  const boxes = options.fields.map(inputBox)
  const body = h(
    'div',
    { class: 'account-form' },
    h(
      'div',
      { class: 'account-banner' },
      h('img', { src: './branding/oath-forge-icon.png', alt: '' }),
      h('div', { class: 'account-title' }, h('h3', {}, options.heading), h('p', {}, options.text))
    ),
    h(
      'div',
      { class: 'form-stack' },
      ...options.fields.map((f, i) =>
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, f.label), boxes[i]!.el)
      )
    )
  )
  const modal: Modal = openModal({
    title: options.title,
    icon: options.icon,
    width: 400,
    body,
    buttons: [
      {
        label: options.title,
        kind: 'primary',
        onClick: async () => {
          modal.setError(null)
          const empty = boxes.findIndex((b) => !b.input.value.trim())
          if (empty >= 0) {
            boxes[empty]!.input.focus()
            throw new Error(`Fill in “${options.fields[empty]!.label}”.`)
          }
          // The website can take a few seconds.
          if (go) go.textContent = 'Please wait…'
          try {
            await options.submit(Object.fromEntries(options.fields.map((f, i) => [f.key, boxes[i]!.input.value])))
          } finally {
            if (go) go.textContent = options.title
          }
        }
      }
    ]
  })
  const footer = body.closest('.modal')?.querySelector('.modal-footer')
  const go = footer?.querySelector('.btn.primary')
  const other = h('button', { class: 'account-link', type: 'button' }, options.other.label)
  other.addEventListener('click', () => {
    modal.close()
    options.other.open()
  })
  footer?.append(h('p', { class: 'account-switch' }, options.other.question, ' ', other))
}

function samePassword(a: string | undefined, b: string | undefined): void {
  if (a !== b) throw new Error('The passwords don’t match.')
}

export function logIn(): void {
  formModal({
    title: 'Log In',
    icon: faRightToBracket,
    heading: 'Welcome Back',
    text: 'Log in with your Oath Forge account.',
    fields: [
      { key: 'email', label: 'Email', icon: faEnvelope, type: 'email', max: 254 },
      { key: 'password', label: 'Password', icon: faLock, type: 'password' }
    ],
    submit: (v) => window.api.account.login(v.email!, v.password!),
    other: { question: 'New here?', label: 'Create an account', open: signUp }
  })
}

function signUp(): void {
  formModal({
    title: 'Create Account',
    icon: faUserPlus,
    heading: 'Join Oath Forge',
    text: 'One account for the app and the website.',
    fields: [
      { key: 'name', label: 'Name', icon: faUser, max: 40 },
      { key: 'email', label: 'Email', icon: faEnvelope, type: 'email', max: 254 },
      { key: 'password', label: 'Password', icon: faLock, type: 'password', placeholder: 'At least 10 characters' },
      { key: 'again', label: 'Password again', icon: faLock, type: 'password' }
    ],
    submit: async (v) => {
      samePassword(v.password, v.again)
      await window.api.account.signup(v.name!, v.email!, v.password!)
    },
    other: { question: 'Already have one?', label: 'Log in', open: logIn }
  })
}

/** The account, set up like the website's account page (account.html of the site). It is changed there. */
function showAccount(start: Account): void {
  const view = h('div', { class: 'account-profile' })
  const badge = (icon: IconDefinition, text: string, kind = ''): HTMLElement =>
    h('li', { class: `account-badge ${kind}` }, fa(icon), text)
  const stat = (label: string, value: string): HTMLElement => h('div', {}, h('dt', {}, label), h('dd', {}, value))
  const detail = (icon: IconDefinition, label: string, value: string): HTMLElement =>
    h('div', {}, fa(icon), h('dt', {}, label), h('dd', {}, value))
  const draw = (account: Account): void => {
    const rank = rankOf(account)
    const joined = new Date(account.createdAt * 1000)
    const days = Math.max(0, Math.floor((Date.now() - joined.getTime()) / 86_400_000))
    view.replaceChildren(
      h(
        'div',
        { class: 'account-banner' },
        avatar(account),
        h(
          'div',
          { class: 'account-title' },
          h('h3', {}, account.name),
          h(
            'ul',
            { class: 'account-badges' },
            // A subscriber has a badge of its own.
            rank === 'Subscriber' ? null : badge(faShieldHalved, rank),
            account.subscribed ? badge(faFire, 'Subscriber', 'hot') : null
          )
        )
      ),
      h(
        'dl',
        { class: 'account-stats' },
        stat('Joined', joined.toLocaleDateString(undefined, { dateStyle: 'medium' })),
        stat('Days as a member', days.toLocaleString()),
        stat('Rank', rank)
      ),
      h(
        'dl',
        { class: 'account-details' },
        detail(faUser, 'Name', account.name),
        detail(faEnvelope, 'Email', account.email),
        detail(faCrown, 'Subscription', account.subscribed ? 'Active' : 'None')
      )
    )
  }
  draw(start)
  const stop = window.api.account.onChange((account) => {
    if (account && view.isConnected) return draw(account)
    stop()
    if (view.isConnected) modal.close()
  })
  const site = h('button', { class: 'btn ghost', type: 'button' }, 'View on Site')
  site.addEventListener('click', () => window.open(ACCOUNT_PAGE))
  const modal = openModal({
    title: 'Your Account',
    icon: faCircleUser,
    width: 520,
    body: view,
    onCancel: stop,
    footerStart: site,
    buttons: [{ label: 'Log Out', icon: faRightFromBracket, onClick: () => window.api.account.logout() }]
  })
  // It may have been changed on the website since.
  window.api.account.refresh().catch((err) => console.warn('Account:', errorMessage(err)))
}

import {
  addMedia,
  CODE_LENGTH,
  CREATOR_MAX,
  deleteMedia,
  logIn,
  logOut,
  NOTES_MAX,
  RATING_MAX,
  TITLE_MAX,
  updateMedia,
  watchLogin,
  watchMedia,
} from './tracker-store.js'

const WATCH = { want: 'To watch', active: 'Watching', done: 'Watched' }
const LISTEN = { want: 'To listen', active: 'Listening', done: 'Listened' }

// Ids are stored with each item and checked in firestore.rules.
const CATEGORIES = [
  { id: 'movies', label: 'Movies', creator: 'Director', status: WATCH },
  { id: 'books', label: 'Books', creator: 'Author', status: { want: 'To read', active: 'Reading', done: 'Read' } },
  { id: 'songs', label: 'Songs', creator: 'Artist', status: LISTEN },
  { id: 'albums', label: 'Albums', creator: 'Artist', status: LISTEN },
  { id: 'games', label: 'Games', creator: 'Studio', status: { want: 'To play', active: 'Playing', done: 'Played' } },
  { id: 'anime', label: 'Anime', creator: 'Studio', status: WATCH },
  { id: 'standup', label: 'Stand-up comedy', creator: 'Comedian', status: WATCH },
]
const STATUSES = ['want', 'active', 'done']
// In-progress items lead the list; new entries default to "want".
const GROUP_ORDER = ['active', 'want', 'done']

const range = (n) => Array.from({ length: n }, (_, i) => i + 1)

const statusRadios = (name) =>
  STATUSES.map(
    (status) => `
      <label class="tracker-choice">
        <input type="radio" name="${name}" value="${status}" ${status === 'want' ? 'checked' : ''} />
        <span data-status-label="${status}"></span>
      </label>`,
  ).join('')

const loginHtml = `
  <div class="screen-inner login">
    <h2 class="screen-title">Log In</h2>
    <form class="login-form">
      <label class="login-form__label" for="login-code">Enter your ${CODE_LENGTH}-digit code</label>
      <div class="login-code">
        <input id="login-code" class="login-code__input" type="password" inputmode="numeric"
          autocomplete="current-password" maxlength="${CODE_LENGTH}" aria-describedby="login-status" />
        <span class="login-code__slots" aria-hidden="true">
          ${range(CODE_LENGTH).map(() => '<span class="login-code__slot"></span>').join('')}
        </span>
      </div>
      <p id="login-status" class="login-form__status" role="status"></p>
    </form>
  </div>
`

const trackerHtml = `
  <div class="screen-inner tracker">
    <div class="tracker-list">
      <header class="tracker-head">
        <h2 class="screen-title">Tracker</h2>
        <button type="button" class="tracker-text-btn tracker-logout">Log out</button>
      </header>
      <nav class="tracker-tabs" aria-label="Media type">
        ${CATEGORIES.map(
          ({ id, label }) => `
            <button type="button" class="tracker-tab" data-category="${id}">
              ${label} <span class="tracker-tab__count"></span>
            </button>`,
        ).join('')}
      </nav>
      <form class="tracker-add">
        <input class="tracker-input" name="title" type="text" required maxlength="${TITLE_MAX}"
          autocomplete="off" placeholder="Title" aria-label="Title" />
        <input class="tracker-input" name="creator" type="text" maxlength="${CREATOR_MAX}" autocomplete="off" />
        <fieldset class="tracker-choices">
          <legend class="visually-hidden">Status</legend>
          ${statusRadios('status')}
        </fieldset>
        <button type="submit" class="tracker-submit">Add</button>
      </form>
      <p class="tracker-status" role="status"></p>
      <div class="tracker-groups"></div>
    </div>
    <form class="tracker-editor" hidden>
      <h2 class="screen-title">Edit</h2>
      <label class="tracker-field">
        <span class="tracker-label">Title</span>
        <input class="tracker-input" name="title" type="text" required maxlength="${TITLE_MAX}" autocomplete="off" />
      </label>
      <label class="tracker-field">
        <span class="tracker-label" data-creator-label></span>
        <input class="tracker-input" name="creator" type="text" maxlength="${CREATOR_MAX}" autocomplete="off" />
      </label>
      <fieldset class="tracker-field">
        <legend class="tracker-label">Status</legend>
        <div class="tracker-choices">${statusRadios('status')}</div>
      </fieldset>
      <div class="tracker-finished">
        <fieldset class="tracker-field">
          <legend class="tracker-label">Rating</legend>
          <div class="tracker-rating-input">
            ${range(RATING_MAX)
              .map(
                (n) => `
                  <label>
                    <input type="radio" name="rating" value="${n}" aria-label="${n} out of ${RATING_MAX}" />
                    <span class="tracker-dot"></span>
                  </label>`,
              )
              .join('')}
            <label class="tracker-rating-none">
              <input type="radio" name="rating" value="" checked />
              <span>No rating</span>
            </label>
          </div>
        </fieldset>
        <label class="tracker-field">
          <span class="tracker-label">Date finished</span>
          <input class="tracker-input" name="finishedOn" type="date" min="1900-01-01" max="9999-12-31" />
        </label>
      </div>
      <label class="tracker-field">
        <span class="tracker-label">Notes</span>
        <textarea class="tracker-input" name="notes" rows="4" maxlength="${NOTES_MAX}"></textarea>
      </label>
      <p class="tracker-status" role="status"></p>
      <div class="tracker-editor__actions">
        <button type="submit" class="tracker-submit">Save</button>
        <button type="button" class="tracker-text-btn" data-action="cancel">Cancel</button>
        <button type="button" class="tracker-text-btn tracker-delete" data-action="delete">Delete</button>
      </div>
    </form>
  </div>
`

const el = (tag, className, props = {}) => Object.assign(document.createElement(tag), { className, ...props })

const today = () => {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const formatDate = (value) => {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const sortForGroup = (items, status) =>
  [...items].sort(
    (a, b) =>
      (status === 'done' && (b.finishedOn ?? '').localeCompare(a.finishedOn ?? '')) ||
      b.createdAt - a.createdAt,
  )

const loginErrorText = (err) => {
  switch (err?.code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'That code didn’t work. Try again.'
    case 'auth/too-many-requests':
      return 'Too many tries. Wait a few minutes, then try again.'
    case 'auth/network-request-failed':
      return 'Can’t reach the server. Check your connection and try again.'
    case 'auth/operation-not-allowed':
      return 'Log in isn’t set up yet.'
    default:
      return 'Something went wrong. Try again.'
  }
}

/**
 * Log in screen that turns into the media tracker for the owner.
 * `onLoginChange(loggedIn)` runs whenever the screen switches between the two.
 */
export const mountTracker = (root, { onLoginChange }) => {
  let active = false
  let loggedIn = null
  let stopMedia = null
  let items = []
  let loaded = false
  let category = CATEGORIES[0]
  let ui = null

  const focusCode = () => {
    // Skip touch devices, where focusing would pop the keyboard over the screen.
    if (!active || !window.matchMedia('(hover: hover)').matches) return
    root.querySelector('.login-code__input')?.focus({ preventScroll: true })
  }

  const showLogin = () => {
    root.innerHTML = loginHtml
    const form = root.querySelector('.login-form')
    const input = root.querySelector('.login-code__input')
    const slots = [...root.querySelectorAll('.login-code__slot')]
    const status = root.querySelector('.login-form__status')
    let busy = false

    const syncSlots = () => {
      slots.forEach((slot, i) => {
        slot.classList.toggle('is-filled', i < input.value.length)
        slot.classList.toggle('is-next', i === input.value.length)
      })
    }

    const submit = async () => {
      if (busy) return
      if (input.value.length < CODE_LENGTH) {
        status.textContent = `The code is ${CODE_LENGTH} digits.`
        return
      }
      busy = true
      input.readOnly = true
      form.classList.remove('is-wrong')
      status.textContent = 'Checking…'
      try {
        await logIn(input.value)
      } catch (err) {
        status.textContent = loginErrorText(err)
        form.classList.add('is-wrong')
        input.value = ''
        input.readOnly = false
        busy = false
        syncSlots()
      }
    }

    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, CODE_LENGTH)
      if (input.value) {
        status.textContent = ''
        form.classList.remove('is-wrong')
      }
      syncSlots()
      if (input.value.length === CODE_LENGTH) submit()
    })
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      submit()
    })
    syncSlots()
    focusCode()
  }

  const setListStatus = (text) => {
    if (ui) ui.listStatus.textContent = text
  }

  const syncStatusLabels = (form) => {
    form.querySelectorAll('[data-status-label]').forEach((label) => {
      label.textContent = category.status[label.dataset.statusLabel]
    })
  }

  const setStatus = (item, status) => {
    const fields = { status }
    if (status === 'done' && !item.finishedOn) fields.finishedOn = today()
    updateMedia(item.id, fields).catch(() => setListStatus(`Couldn’t update “${item.title}”. Try again.`))
  }

  const itemRow = (item) => {
    const row = el('li', 'tracker-item')
    row.dataset.id = item.id
    const done = item.status === 'done'

    const check = el('button', 'tracker-check', { type: 'button' })
    check.dataset.action = 'check'
    check.setAttribute('aria-pressed', String(done))
    check.setAttribute('aria-label', `${category.status.done}: ${item.title}`)
    check.append(el('span', 'tracker-dot'))
    check.addEventListener('click', () => setStatus(item, done ? 'want' : 'done'))

    const open = el('button', 'tracker-item__open', { type: 'button' })
    open.dataset.action = 'open'
    open.setAttribute('aria-label', `Edit ${item.title}`)
    open.append(el('span', 'tracker-item__title', { textContent: item.title }))
    const meta = [item.creator, done && item.finishedOn && formatDate(item.finishedOn)].filter(Boolean)
    if (meta.length) open.append(el('span', 'tracker-item__meta', { textContent: meta.join(' · ') }))
    if (item.notes) open.append(el('span', 'tracker-item__notes', { textContent: item.notes }))
    open.addEventListener('click', () => openEditor(item))

    row.append(check, open)

    if (done && item.rating) {
      const rating = el('span', 'tracker-rating')
      rating.setAttribute('role', 'img')
      rating.setAttribute('aria-label', `Rated ${item.rating} out of ${RATING_MAX}`)
      range(RATING_MAX).forEach((n) => {
        rating.append(el('span', `tracker-dot${n <= item.rating ? ' is-on' : ''}`))
      })
      row.append(rating)
    } else if (item.status === 'want') {
      const start = el('button', 'tracker-text-btn', { type: 'button', textContent: 'Start' })
      start.dataset.action = 'start'
      start.setAttribute('aria-label', `Start ${item.title}`)
      start.addEventListener('click', () => setStatus(item, 'active'))
      row.append(start)
    }
    return row
  }

  const focusRow = (id, action = 'open') => {
    ui.groups
      .querySelector(`[data-id="${CSS.escape(id)}"] [data-action="${action}"]`)
      ?.focus({ preventScroll: true })
  }

  const renderList = () => {
    if (!ui) return
    ui.tabs.forEach((tab) => {
      const current = tab.dataset.category === category.id
      tab.setAttribute('aria-current', String(current))
      const count = items.filter((item) => item.category === tab.dataset.category).length
      tab.querySelector('.tracker-tab__count').textContent = count || ''
    })

    // Rows are rebuilt on every change, so put keyboard focus back where it was.
    const focused = ui.groups.contains(document.activeElement) ? document.activeElement : null
    const focusedId = focused?.closest('[data-id]')?.dataset.id
    const focusedAction = focused?.dataset.action

    const inCategory = items.filter((item) => item.category === category.id)
    const sections = GROUP_ORDER.flatMap((status) => {
      const group = sortForGroup(
        inCategory.filter((item) => item.status === status),
        status,
      )
      if (!group.length) return []
      const section = el('section', 'tracker-group')
      const heading = el('h3', 'tracker-label', { textContent: `${category.status[status]} ` })
      heading.append(el('span', 'tracker-tab__count', { textContent: group.length }))
      const list = el('ul', 'tracker-items')
      list.append(...group.map(itemRow))
      section.append(heading, list)
      return [section]
    })
    if (!sections.length && loaded) {
      sections.push(
        el('p', 'tracker-empty', {
          textContent: `No ${category.label.toLowerCase()} yet. Add the first one above.`,
        }),
      )
    }
    ui.groups.replaceChildren(...sections)
    if (focusedId) {
      focusRow(focusedId, focusedAction)
      if (!ui.groups.contains(document.activeElement)) focusRow(focusedId)
    }
  }

  const selectCategory = (next) => {
    category = next
    const { creator } = ui.addForm.elements
    creator.placeholder = category.creator
    creator.setAttribute('aria-label', category.creator)
    syncStatusLabels(ui.addForm)
    setListStatus('')
    renderList()
  }

  const syncEditorFinished = () => {
    const { status, finishedOn } = ui.editor.elements
    const done = status.value === 'done'
    ui.finished.hidden = !done
    if (done && !finishedOn.value) finishedOn.value = today()
  }

  const resetDelete = () => {
    ui.deleteBtn.textContent = 'Delete'
    ui.deleteBtn.classList.remove('is-armed')
  }

  const openEditor = (item, message = '') => {
    const fields = ui.editor.elements
    ui.editing = item
    fields.title.value = item.title
    fields.creator.value = item.creator
    fields.status.value = item.status
    fields.rating.value = item.rating ?? ''
    fields.finishedOn.value = item.finishedOn ?? ''
    fields.notes.value = item.notes
    ui.editor.querySelector('[data-creator-label]').textContent = category.creator
    ui.editorStatus.textContent = message
    syncStatusLabels(ui.editor)
    // Only prefill the date when the user changes the status, not for a date they cleared.
    ui.finished.hidden = item.status !== 'done'
    resetDelete()
    ui.scrollTop = root.scrollTop
    ui.list.hidden = true
    ui.editor.hidden = false
    root.scrollTop = 0
    if (window.matchMedia('(hover: hover)').matches) fields.title.focus({ preventScroll: true })
  }

  const closeEditor = () => {
    const { id } = ui.editing
    ui.editing = null
    ui.editor.hidden = true
    ui.list.hidden = false
    root.scrollTop = ui.scrollTop
    focusRow(id)
  }

  const saveEditor = () => {
    const item = ui.editing
    const fields = ui.editor.elements
    const title = fields.title.value.trim()
    if (!title) {
      ui.editorStatus.textContent = 'Add a title.'
      fields.title.focus()
      return
    }
    const draft = {
      title,
      creator: fields.creator.value.trim(),
      status: fields.status.value,
      rating: Number(fields.rating.value) || null,
      finishedOn: fields.finishedOn.value || null,
      notes: fields.notes.value.trim(),
    }
    closeEditor()
    updateMedia(item.id, draft).catch(() => {
      const message = 'Couldn’t save your changes. Try again.'
      // Reopen with the unsaved text, unless the user has moved on.
      if (ui && !ui.editing && category.id === item.category) openEditor({ ...item, ...draft }, message)
      else setListStatus(`Couldn’t save changes to “${title}”.`)
    })
  }

  const addFromForm = () => {
    const { title: titleInput, creator: creatorInput, status } = ui.addForm.elements
    const title = titleInput.value.trim()
    const creator = creatorInput.value.trim()
    if (!title) {
      setListStatus('Add a title.')
      titleInput.focus()
      return
    }
    setListStatus('')
    addMedia({
      category: category.id,
      title,
      creator,
      status: status.value,
      finishedOn: status.value === 'done' ? today() : null,
    }).catch(() => setListStatus(`Couldn’t add “${title}”. Try again.`))
    titleInput.value = ''
    creatorInput.value = ''
    titleInput.focus({ preventScroll: true })
  }

  const showTracker = () => {
    root.innerHTML = trackerHtml
    const editor = root.querySelector('.tracker-editor')
    ui = {
      list: root.querySelector('.tracker-list'),
      tabs: [...root.querySelectorAll('.tracker-tab')],
      addForm: root.querySelector('.tracker-add'),
      listStatus: root.querySelector('.tracker-list .tracker-status'),
      groups: root.querySelector('.tracker-groups'),
      editor,
      editorStatus: editor.querySelector('.tracker-status'),
      finished: editor.querySelector('.tracker-finished'),
      deleteBtn: editor.querySelector('[data-action="delete"]'),
      editing: null,
      scrollTop: 0,
    }

    root.querySelector('.tracker-logout').addEventListener('click', () => {
      logOut().catch(() => setListStatus('Couldn’t log out. Try again.'))
    })
    ui.tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        selectCategory(CATEGORIES.find(({ id }) => id === tab.dataset.category))
      })
    })
    ui.addForm.addEventListener('submit', (e) => {
      e.preventDefault()
      addFromForm()
    })
    editor.addEventListener('submit', (e) => {
      e.preventDefault()
      saveEditor()
    })
    editor.addEventListener('change', (e) => {
      if (e.target.name === 'status') syncEditorFinished()
    })
    editor.querySelector('[data-action="cancel"]').addEventListener('click', closeEditor)
    ui.deleteBtn.addEventListener('click', () => {
      if (!ui.deleteBtn.classList.contains('is-armed')) {
        ui.deleteBtn.classList.add('is-armed')
        ui.deleteBtn.textContent = 'Delete for good?'
        return
      }
      const { id, title } = ui.editing
      closeEditor()
      deleteMedia(id).catch(() => setListStatus(`Couldn’t delete “${title}”. Try again.`))
    })
    ui.deleteBtn.addEventListener('blur', resetDelete)

    selectCategory(category)
    setListStatus('Loading…')
    stopMedia = watchMedia(
      (next) => {
        if (!loaded) setListStatus('')
        loaded = true
        items = next
        renderList()
      },
      () => setListStatus('Couldn’t load your list. Reload the page to try again.'),
    )
  }

  watchLogin((next) => {
    if (next === loggedIn) return
    loggedIn = next
    stopMedia?.()
    stopMedia = null
    items = []
    loaded = false
    ui = null
    root.scrollTop = 0
    if (loggedIn) showTracker()
    else showLogin()
    onLoginChange(loggedIn)
  })

  return {
    /** Off-screen, the forms must not take keyboard focus. */
    setActive(next) {
      active = next
      root.inert = !next
      focusCode()
    },
  }
}

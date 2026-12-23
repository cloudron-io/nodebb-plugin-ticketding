'use strict';

(async () => {
	const hooks = await app.require('hooks');
	const alerts = await app.require('alerts');
	const api = await app.require('api');
	const translator = await app.require('translator');

	const STATUSES = ['new', 'open', 'inprogress', 'waiting', 'stale', 'solved', 'closed'];
	const ICONS = {
		new: 'fa-inbox',
		open: 'fa-circle-exclamation',
		inprogress: 'fa-screwdriver-wrench',
		waiting: 'fa-hourglass-half',
		stale: 'fa-clock',
		solved: 'fa-check',
		closed: 'fa-lock',
	};
	const DAY = 86400000;

	let notesPanel = null;

	const tr = key => translator.translate(`[[ticketding:${key}]]`);

	function escapeHtml(str) {
		return String(str == null ? '' : str)
			.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	}

	function data() {
		return ajaxify.data || {};
	}

	function isTopicPage() {
		return data().template && data().template.topic && data().tid;
	}

	function timeago(root) {
		if (window.jQuery && jQuery.fn.timeago) {
			jQuery(root).find('.timeago').timeago();
		}
	}

	function assigneeHtml(assignee) {
		if (!assignee) {
			return '';
		}
		if (assignee.type === 'group') {
			return `<i class="fa fa-users"></i> ${escapeHtml(assignee.group.name)}`;
		}
		const u = assignee.user;
		const pic = u.picture ? `<img src="${escapeHtml(u.picture)}" alt="" class="rounded-circle ticketding-avatar">` : '<i class="fa fa-user"></i>';
		return `${pic} ${escapeHtml(u.username)}`;
	}

	async function statusChip(status) {
		return `<span class="badge ticketding-status ticketding-status-${status}"><i class="fa ${ICONS[status]}"></i> ${escapeHtml(await tr(`status.${status}`))}</span>`;
	}

	// --- Ticket bar on the topic page ---

	async function staffButtons(staff) {
		const assignLabel = staff.assignee ? assigneeHtml(staff.assignee) : `<span class="text-danger">${escapeHtml(await tr('bar.not-assigned'))}</span>`;
		const notesLabel = await translator.translate(`[[ticketding:bar.notes, ${staff.noteCount || 0}]]`);
		return `<button type="button" class="btn btn-sm btn-ghost border ticketding-open-assign d-inline-flex align-items-center gap-1">${assignLabel}</button>
			<button type="button" class="btn btn-sm btn-ghost border ticketding-open-notes"><i class="fa fa-note-sticky text-warning"></i> ${escapeHtml(notesLabel)}</button>`;
	}

	// Not a ticket: staff still see assignment and notes, as with nodebb-plugin-internalnotes
	async function renderStaffBar(d, anchor) {
		const staff = d.ticketdingStaff || {};
		if (!d.ticketdingIsStaff || (!staff.assignee && !staff.noteCount)) {
			return;
		}
		const bar = document.createElement('section');
		bar.className = 'ticketding-bar ticketding-bar-topic card card-body py-2 px-3 mb-3';
		bar.setAttribute('aria-label', await tr('bar.staff'));
		bar.innerHTML = `
			<div class="d-flex flex-wrap align-items-center gap-2">
				<span class="text-uppercase fw-bold small ticketding-staff-label">${escapeHtml(await tr('bar.staff'))}</span>
				${await staffButtons(staff)}
				<button type="button" class="btn btn-sm btn-ghost border ticketding-convert ms-auto"><i class="fa fa-ticket"></i> ${escapeHtml(await tr('tool.make-ticket'))}</button>
			</div>`;
		anchor.parentNode.insertBefore(bar, anchor);
	}

	async function renderTicketBar() {
		document.querySelectorAll('.ticketding-bar').forEach(el => el.remove());
		const d = data();
		const ticket = d.ticketding;
		const isStaff = !!d.ticketdingIsStaff;
		if (!isTopicPage() || (!ticket && !isStaff)) {
			return;
		}
		const anchor = document.querySelector('[component="topic"]');
		if (!anchor) {
			return;
		}
		if (!ticket) {
			await renderStaffBar(d, anchor);
			return;
		}

		const lines = [];
		const headerChip = document.querySelector('[component="topic/labels"] .ticketding-status');
		if (!headerChip) {
			lines.push(await statusChip(ticket.status));
		}
		const meta = [];
		if (ticket.statusAtISO) {
			meta.push(`${escapeHtml(await tr(headerChip ? 'bar.status-changed' : 'bar.since'))} <span class="timeago" title="${ticket.statusAtISO}"></span>`);
		}
		const isAuthor = parseInt(app.user.uid, 10) > 0 && parseInt(app.user.uid, 10) === parseInt(d.uid, 10);
		const ageDays = ticket.statusAt ? (Date.now() - ticket.statusAt) / DAY : 0;
		if (ticket.status === 'waiting' && isAuthor) {
			meta.push(escapeHtml(await tr('bar.reply-needed')));
		} else if (ticket.status === 'waiting' && ticket.staleAfterDays > 0) {
			meta.push(escapeHtml(await translator.translate(`[[ticketding:bar.stale-in, ${Math.max(0, Math.ceil(ticket.staleAfterDays - ageDays))}]]`)));
		} else if (ticket.status === 'stale' && ticket.closeAfterDays > 0) {
			meta.push(escapeHtml(await translator.translate(`[[ticketding:bar.close-in, ${Math.max(0, Math.ceil(ticket.closeAfterDays - ageDays))}]]`)));
		}
		if (meta.length) {
			lines.push(`<span class="small ticketding-muted">${meta.join(' · ')}</span>`);
		}
		if (ticket.answerPid) {
			lines.push(`<a class="small ms-auto" href="${config.relative_path}/post/${ticket.answerPid}"><i class="fa fa-check"></i> ${escapeHtml(await tr('bar.jump-to-answer'))}</a>`);
		}

		let staffRow = '';
		if (isStaff) {
			const staff = d.ticketdingStaff || {};
			const statusItems = (await Promise.all(STATUSES.map(async s => `<li><a class="dropdown-item ${s === ticket.status ? 'active' : ''}" href="#" data-ticketding-status="${s}"><i class="fa fa-fw ${ICONS[s]}"></i> ${escapeHtml(await tr(`status.${s}`))}</a></li>`))).join('');
			staffRow = `
				<div class="d-flex flex-wrap align-items-center gap-2 mt-2">
					<span class="text-uppercase fw-bold small ticketding-staff-label">${escapeHtml(await tr('bar.staff'))}</span>
					<div class="dropdown">
						<button type="button" class="btn btn-sm btn-ghost border dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false">${escapeHtml(await tr('bar.change-status'))}</button>
						<ul class="dropdown-menu">${statusItems}</ul>
					</div>
					${await staffButtons(staff)}
				</div>`;
		}

		const bar = document.createElement('section');
		bar.className = `ticketding-bar ticketding-bar-${ticket.status} card card-body py-2 px-3 mb-3`;
		bar.setAttribute('aria-label', await tr('bar.label'));
		bar.innerHTML = `<div class="d-flex flex-wrap align-items-center gap-2">${lines.join('')}</div>${staffRow}`;
		anchor.parentNode.insertBefore(bar, anchor);
		timeago(bar);

		bar.querySelectorAll('[data-ticketding-status]').forEach((item) => {
			item.addEventListener('click', async (e) => {
				e.preventDefault();
				const status = item.getAttribute('data-ticketding-status');
				try {
					await api.put(`/plugins/ticketding/tickets/${d.tid}/status`, { status });
					alerts.success(await translator.translate(`[[ticketding:status.changed, [[ticketding:status.${status}]]]]`));
					ajaxify.refresh();
				} catch (err) {
					alerts.error(err);
				}
			});
		});
	}

	// --- Ticket controls in the quick reply and the reply composer ---

	function isStaffOnTicket() {
		const d = data();
		return !!(isTopicPage() && d.ticketding && d.ticketdingIsStaff);
	}

	async function editorControls() {
		const d = data();
		const [auto, label] = await Promise.all([tr('composer.status-auto'), tr('composer.status-label')]);
		const options = (await Promise.all(STATUSES.map(async (s) => {
			const name = await (s === d.ticketding.status ? translator.translate(`[[ticketding:composer.status-current, [[ticketding:status.${s}]]]]`) : tr(`status.${s}`));
			return `<option value="${s}">${escapeHtml(name)}</option>`;
		}))).join('');
		const row = document.createElement('div');
		row.className = 'ticketding-editor-controls d-flex align-items-center gap-2';
		row.innerHTML = `
			<span class="text-uppercase fw-bold small ticketding-staff-label">${escapeHtml(await tr('bar.staff'))}</span>
			<select class="form-select form-select-sm ticketding-reply-status" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">
				<option value="">${escapeHtml(auto)}</option>${options}
			</select>
			${await staffButtons(d.ticketdingStaff || {})}`;
		return row;
	}

	async function updateHeaderChip(status) {
		const chip = document.querySelector('[component="topic/labels"] .ticketding-status');
		if (!chip) {
			return;
		}
		chip.className = chip.className.replace(/ticketding-status-\w+/, `ticketding-status-${status}`);
		chip.innerHTML = `<i class="fa ${ICONS[status]}"></i><span> ${escapeHtml(await tr(`status.${status}`))}</span>`;
	}

	function statusApplied(status) {
		const ticket = data().ticketding;
		if (!status || !ticket || !isTopicPage()) {
			return;
		}
		ticket.status = status;
		ticket.statusAt = Date.now();
		ticket.statusAtISO = new Date().toISOString();
		updateHeaderChip(status);
		renderTicketBar();
		renderQuickReplyControls();
	}

	let quickReplyStatus = null;
	let quickReplySent = null;

	async function renderQuickReplyControls() {
		document.querySelectorAll('[component="topic/quickreply/container"] .ticketding-editor-controls').forEach(el => el.remove());
		if (!isStaffOnTicket()) {
			return;
		}
		const target = document.querySelector('[component="topic/quickreply/container"] .justify-content-end');
		if (!target) {
			return;
		}
		const row = await editorControls();
		row.classList.add('me-auto');
		target.querySelectorAll('.ticketding-editor-controls').forEach(el => el.remove());
		target.classList.add('flex-wrap');
		target.prepend(row);
	}

	// Core quick reply has no payload filter: remember the pick on click, add it in filter:api.options
	document.addEventListener('click', (e) => {
		if (!e.target.closest('[component="topic/quickreply/button"]')) {
			return;
		}
		const select = document.querySelector('[component="topic/quickreply/container"] .ticketding-reply-status');
		quickReplyStatus = select && select.value ? { tid: String(data().tid), status: select.value, at: Date.now() } : null;
		quickReplySent = null;
	}, true);

	hooks.on('filter:api.options', (hookData) => {
		const pending = quickReplyStatus;
		const { options } = hookData;
		if (!pending || Date.now() - pending.at > 5000 || options.method !== 'POST' || typeof options.data !== 'string') {
			return hookData;
		}
		let body;
		try {
			body = JSON.parse(options.data);
		} catch (_err) {
			return hookData;
		}
		if (!body || String(body.tid) !== pending.tid || !('content' in body) || body.pid || body.ticketdingStatus) {
			return hookData;
		}
		quickReplyStatus = null;
		body.ticketdingStatus = pending.status;
		options.data = JSON.stringify(body);
		quickReplySent = pending.status;
		return hookData;
	});

	hooks.on('action:quickreply.success', () => {
		const status = quickReplySent;
		quickReplySent = null;
		statusApplied(status);
	});

	hooks.on('action:composer.enhanced', async ({ postContainer, postData }) => {
		const container = postContainer && postContainer.get ? postContainer.get(0) : postContainer;
		if (!container || container.querySelector('.ticketding-editor-controls')) {
			return;
		}
		if (!postData || postData.action !== 'posts.reply' || String(postData.tid) !== String(data().tid) || !isStaffOnTicket()) {
			return;
		}
		const actions = container.querySelector('.title-container .action-bar');
		if (!actions) {
			return;
		}
		const row = await editorControls();
		row.classList.add('flex-shrink-0');
		actions.before(row);
	});

	hooks.on('filter:composer.submit', (hookData) => {
		const { composerEl, action, composerData } = hookData;
		const el = composerEl && composerEl.get ? composerEl.get(0) : composerEl;
		const select = el && el.querySelector('.ticketding-reply-status');
		if (action === 'posts.reply' && select && select.value) {
			composerData.ticketdingStatus = select.value;
		}
		return hookData;
	});

	hooks.on('action:composer.posts.reply', ({ composerData }) => {
		if (composerData && composerData.ticketdingStatus && String(composerData.tid) === String(data().tid)) {
			statusApplied(composerData.ticketdingStatus);
		}
	});

	// --- Accepted answer highlight ---

	async function markAnswer() {
		const d = data();
		const pid = d.ticketding && d.ticketding.answerPid;
		document.querySelectorAll('[component="post"].ticketding-answer').forEach(el => el.classList.remove('ticketding-answer'));
		if (!pid) {
			return;
		}
		const el = document.querySelector(`[component="post"][data-pid="${pid}"]`);
		if (!el) {
			return;
		}
		el.classList.add('ticketding-answer');
		el.setAttribute('data-ticketding-label', await tr('bar.accepted-answer'));
	}

	// --- Staff badges (assignee, note count) on topic lists ---

	function renderListBadges() {
		const topicsList = data().topics || (data().category && data().category.topics) || [];
		topicsList.forEach((topic) => {
			if (!topic || !topic.ticketdingStaff) {
				return;
			}
			const row = document.querySelector(`[component="category/topic"][data-tid="${topic.tid}"]`);
			const title = row && (row.querySelector('[component="topic/header"]') || row.querySelector('.title'));
			if (!title) {
				return;
			}
			title.querySelectorAll('.ticketding-staff-badge').forEach(el => el.remove());
			const { assignee, noteCount } = topic.ticketdingStaff;
			const wrap = document.createElement('span');
			wrap.className = 'ticketding-staff-badge d-inline-flex gap-1 ms-2 align-middle';
			let html = '';
			if (assignee) {
				html += `<span class="badge text-bg-light border fw-normal">${assigneeHtml(assignee)}</span>`;
			}
			if (noteCount) {
				html += `<span class="badge text-bg-warning fw-normal"><i class="fa fa-note-sticky"></i> ${parseInt(noteCount, 10)}</span>`;
			}
			if (html) {
				wrap.innerHTML = html;
				title.appendChild(wrap);
			}
		});
	}

	// --- Internal notes panel ---

	async function buildNotesPanel() {
		if (notesPanel) {
			return notesPanel;
		}
		const [title, staffOnly, placeholder, add, close] = await Promise.all(['notes.title', 'notes.staff-only', 'notes.placeholder', 'notes.add', 'notes.close'].map(tr));
		notesPanel = document.createElement('aside');
		notesPanel.className = 'ticketding-notes-panel hidden';
		notesPanel.setAttribute('aria-label', title);
		notesPanel.innerHTML = `
			<div class="ticketding-notes-header d-flex justify-content-between align-items-center">
				<h5 class="mb-0"><i class="fa fa-note-sticky"></i> ${escapeHtml(title)}</h5>
				<span class="badge text-bg-warning">${escapeHtml(staffOnly)}</span>
			</div>
			<div class="ticketding-notes-list"></div>
			<div class="ticketding-notes-form">
				<label class="visually-hidden" for="ticketding-note-input">${escapeHtml(placeholder)}</label>
				<textarea id="ticketding-note-input" class="form-control" rows="3" maxlength="5000" placeholder="${escapeHtml(placeholder)}"></textarea>
				<div class="d-flex gap-2 mt-2">
					<button type="button" class="btn btn-warning btn-sm fw-semibold ticketding-note-add">${escapeHtml(add)}</button>
					<button type="button" class="btn btn-secondary btn-sm ticketding-note-close">${escapeHtml(close)}</button>
				</div>
			</div>`;
		document.body.appendChild(notesPanel);
		notesPanel.querySelector('.ticketding-note-close').addEventListener('click', () => notesPanel.classList.add('hidden'));
		notesPanel.querySelector('.ticketding-note-add').addEventListener('click', submitNote);
		notesPanel.querySelector('textarea').addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
				submitNote();
			}
		});
		return notesPanel;
	}

	async function updateNoteCount(tid, count) {
		const d = data();
		if (String(d.tid) !== String(tid)) {
			return;
		}
		d.ticketdingStaff = d.ticketdingStaff || {};
		if (d.ticketdingStaff.noteCount === count) {
			return;
		}
		d.ticketdingStaff.noteCount = count;
		if (!document.querySelector('.ticketding-bar')) {
			await renderTicketBar();
		}
		const label = escapeHtml(await translator.translate(`[[ticketding:bar.notes, ${count}]]`));
		document.querySelectorAll('.ticketding-open-notes').forEach((btn) => {
			btn.innerHTML = `<i class="fa fa-note-sticky text-warning"></i> ${label}`;
		});
	}

	async function loadNotes() {
		const tid = data().tid;
		const list = notesPanel.querySelector('.ticketding-notes-list');
		try {
			const { notes } = await api.get(`/plugins/ticketding/topics/${tid}/notes`, {});
			await updateNoteCount(tid, notes.length);
			if (!notes.length) {
				list.innerHTML = `<p class="text-secondary p-3 mb-0">${escapeHtml(await tr('notes.empty'))}</p>`;
				return;
			}
			const del = await tr('notes.delete');
			list.innerHTML = notes.map(note => `
				<div class="ticketding-note" data-note-id="${parseInt(note.noteId, 10)}">
					<div class="d-flex align-items-center gap-2 small mb-1">
						<strong>${escapeHtml(note.user.username || '?')}</strong>
						<span class="timeago text-secondary" title="${escapeHtml(note.timestampISO)}"></span>
						<button type="button" class="btn btn-link btn-sm text-danger p-0 ms-auto ticketding-note-delete" title="${escapeHtml(del)}" aria-label="${escapeHtml(del)}"><i class="fa fa-trash"></i></button>
					</div>
					<div class="ticketding-note-content content">${note.contentHtml}</div>
				</div>`).join('');
			timeago(list);
			list.querySelectorAll('.ticketding-note-delete').forEach((btn) => {
				btn.addEventListener('click', async () => {
					const noteId = btn.closest('[data-note-id]').getAttribute('data-note-id');
					if (!window.confirm(await tr('notes.confirm-delete'))) {
						return;
					}
					try {
						await api.del(`/plugins/ticketding/topics/${tid}/notes/${noteId}`, {});
						alerts.success(await tr('notes.deleted'));
						await loadNotes();
					} catch (err) {
						alerts.error(err);
					}
				});
			});
		} catch (_err) {
			list.innerHTML = `<p class="text-secondary p-3 mb-0">${escapeHtml(await tr('notes.error'))}</p>`;
		}
	}

	async function submitNote() {
		const textarea = notesPanel.querySelector('textarea');
		const content = textarea.value.trim();
		if (!content) {
			return;
		}
		try {
			await api.post(`/plugins/ticketding/topics/${data().tid}/notes`, { content });
			textarea.value = '';
			alerts.success(await tr('notes.added'));
			await loadNotes();
		} catch (err) {
			alerts.error(err);
		}
	}

	async function openNotes() {
		if (!data().tid) {
			return;
		}
		await buildNotesPanel();
		notesPanel.classList.remove('hidden');
		await loadNotes();
		notesPanel.querySelector('textarea').focus();
	}

	// --- Event wiring ---

	$(document).on('click', '.ticketding-open-notes', (e) => {
		e.preventDefault();
		openNotes();
	});

	$(document).on('click', '.ticketding-open-assign', async (e) => {
		e.preventDefault();
		const modal = await app.require('ticketding/assign-modal');
		modal.forTopic(data().tid, () => ajaxify.refresh());
	});

	$(document).on('click', '.ticketding-convert', async (e) => {
		e.preventDefault();
		const isTicket = !data().ticketding;
		try {
			await api.put(`/plugins/ticketding/tickets/${data().tid}/convert`, { isTicket });
			alerts.success(await tr(isTicket ? 'converted.ticket' : 'converted.topic'));
			ajaxify.refresh();
		} catch (err) {
			alerts.error(err);
		}
	});

	$(document).on('click', '[component="ticketding/accept"], [component="ticketding/unaccept"]', async function (e) {
		e.preventDefault();
		const accept = this.getAttribute('component') === 'ticketding/accept';
		const pid = $(this).parents('[data-pid]').attr('data-pid');
		const tid = data().tid;
		try {
			if (accept) {
				await api.put(`/plugins/ticketding/tickets/${tid}/answer`, { pid });
			} else {
				await api.del(`/plugins/ticketding/tickets/${tid}/answer`, {});
			}
			alerts.success(await tr(accept ? 'post.accepted' : 'post.unaccepted'));
			ajaxify.refresh();
		} catch (err) {
			alerts.error(err);
		}
	});

	hooks.on('action:ajaxify.end', () => {
		if (notesPanel && !isTopicPage()) {
			notesPanel.classList.add('hidden');
		}
		renderTicketBar();
		renderQuickReplyControls();
		markAnswer();
		renderListBadges();
	});
	hooks.on('action:posts.loaded', markAnswer);
	hooks.on('action:topics.loaded', renderListBadges);
})();

'use strict';

import * as api from 'api';
import * as alerts from 'alerts';
import * as translator from 'translator';

function escapeHtml(str) {
	return String(str == null ? '' : str)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function tr(keys) {
	return await Promise.all(keys.map(key => translator.translate(`[[ticketding:${key}]]`)));
}

function setupSearch(input, list, searchFn, onSelect) {
	let timer;
	input.addEventListener('input', () => {
		clearTimeout(timer);
		timer = setTimeout(async () => {
			const query = input.value.trim();
			if (query.length < 2) {
				list.innerHTML = '';
				return;
			}
			try {
				const items = await searchFn(query);
				list.innerHTML = items.map(item => `
					<button type="button" class="list-group-item list-group-item-action d-flex align-items-center gap-2" data-id="${escapeHtml(item.id)}">
						${item.icon ? `<i class="fa ${escapeHtml(item.icon)}"></i>` : ''}${escapeHtml(item.label)}
						${item.extra ? `<span class="text-secondary small ms-auto">${escapeHtml(item.extra)}</span>` : ''}
					</button>`).join('');
				list.querySelectorAll('[data-id]').forEach((el) => {
					el.addEventListener('click', () => {
						const item = items.find(i => String(i.id) === el.getAttribute('data-id'));
						if (item) {
							input.value = item.label;
							list.innerHTML = '';
							onSelect(item);
						}
					});
				});
			} catch (_err) {
				list.innerHTML = '';
			}
		}, 300);
	});
}

/**
 * Opens the assign dialog. `apply(target)` gets `{ type, id }` or `null` (unassign)
 * and does the actual API call, so the dialog works for one topic and for bulk selections.
 */
export async function open({ apply, onDone }) {
	const [title, myself, noOne, tabUser, tabGroup, searchUser, searchGroup, selectedLabel, confirm, cancel, selectFirst, done, removed] = await tr([
		'assign.title', 'assign.myself', 'assign.no-one', 'assign.tab-user', 'assign.tab-group', 'assign.search-user',
		'assign.search-group', 'assign.selected', 'assign.confirm', 'assign.cancel', 'assign.select-first', 'assign.done', 'assign.removed',
	]);
	let selection = null;

	const run = async (target) => {
		try {
			await apply(target);
			alerts.success(target ? done : removed);
			if (onDone) {
				onDone(target);
			}
			return true;
		} catch (err) {
			alerts.error(err);
			return false;
		}
	};

	const dialog = bootbox.dialog({
		title: `<i class="fa fa-user-plus me-2"></i>${escapeHtml(title)}`,
		message: `
			<div class="ticketding-assign d-flex flex-column gap-2">
				<div class="d-flex gap-2">
					<button type="button" class="btn btn-outline-primary flex-fill" data-assign="self"><i class="fa fa-hand-point-right me-1"></i>${escapeHtml(myself)}</button>
					<button type="button" class="btn btn-outline-secondary flex-fill" data-assign="none"><i class="fa fa-user-xmark me-1"></i>${escapeHtml(noOne)}</button>
				</div>
				<div class="ticketding-quick d-flex flex-wrap gap-1 py-2"></div>
				<ul class="nav nav-tabs">
					<li class="nav-item"><button type="button" class="nav-link active" data-pane="user"><i class="fa fa-user me-1"></i>${escapeHtml(tabUser)}</button></li>
					<li class="nav-item"><button type="button" class="nav-link" data-pane="group"><i class="fa fa-users me-1"></i>${escapeHtml(tabGroup)}</button></li>
				</ul>
				<div class="position-relative" data-pane-body="user">
					<input type="text" class="form-control" data-search="user" placeholder="${escapeHtml(searchUser)}" autocomplete="off" aria-label="${escapeHtml(searchUser)}">
					<div class="list-group ticketding-suggestions" data-suggestions="user"></div>
				</div>
				<div class="position-relative d-none" data-pane-body="group">
					<input type="text" class="form-control" data-search="group" placeholder="${escapeHtml(searchGroup)}" autocomplete="off" aria-label="${escapeHtml(searchGroup)}">
					<div class="list-group ticketding-suggestions" data-suggestions="group"></div>
				</div>
				<div class="alert alert-secondary d-none mb-0 ticketding-selection"><small class="text-secondary">${escapeHtml(selectedLabel)}:</small> <strong></strong></div>
			</div>`,
		buttons: {
			cancel: { label: cancel, className: 'btn-secondary' },
			confirm: {
				label: confirm,
				className: 'btn-primary',
				callback: () => {
					if (!selection) {
						alerts.error(selectFirst);
						return false;
					}
					run(selection);
				},
			},
		},
	});

	dialog.on('shown.bs.modal', () => {
		const el = dialog[0];
		const select = (type, id, label) => {
			selection = { type, id };
			const box = el.querySelector('.ticketding-selection');
			box.querySelector('strong').textContent = label;
			box.classList.remove('d-none');
		};
		el.querySelectorAll('[data-pane]').forEach((tab) => {
			tab.addEventListener('click', () => {
				el.querySelectorAll('[data-pane]').forEach(t => t.classList.toggle('active', t === tab));
				el.querySelectorAll('[data-pane-body]').forEach((body) => {
					body.classList.toggle('d-none', body.getAttribute('data-pane-body') !== tab.getAttribute('data-pane'));
				});
			});
		});
		el.querySelector('[data-assign="self"]').addEventListener('click', async () => {
			if (await run({ type: 'user', id: app.user.uid })) {
				dialog.modal('hide');
			}
		});
		el.querySelector('[data-assign="none"]').addEventListener('click', async () => {
			if (await run(null)) {
				dialog.modal('hide');
			}
		});

		api.get('/plugins/ticketding/assignable-users', {}).then(({ users }) => {
			const quick = el.querySelector('.ticketding-quick');
			// user.picture is already escaped by core (4.12+); escaping again breaks the URL
			quick.innerHTML = users.map(u => `
				<button type="button" class="btn btn-link p-0 ticketding-quick-user" data-uid="${parseInt(u.uid, 10)}" title="${escapeHtml(u.username)}" aria-label="${escapeHtml(u.username)}">
					${u.picture ? `<img src="${escapeHtml(u.picture)}" alt="" class="rounded-circle">` : `<span class="rounded-circle d-inline-flex align-items-center justify-content-center text-white" style="background:${escapeHtml(u['icon:bgColor'])}">${escapeHtml(u['icon:text'])}</span>`}
				</button>`).join('');
			quick.querySelectorAll('[data-uid]').forEach((btn) => {
				btn.addEventListener('click', () => select('user', btn.getAttribute('data-uid'), btn.getAttribute('title')));
			});
		}).catch(() => {});

		setupSearch(el.querySelector('[data-search="user"]'), el.querySelector('[data-suggestions="user"]'), async (query) => {
			const result = await api.get('/api/users', { query, section: 'sort-posts' });
			return (result && result.users ? result.users : []).slice(0, 10).map(u => ({ id: u.uid, label: u.username, icon: 'fa-user' }));
		}, item => select('user', item.id, item.label));

		setupSearch(el.querySelector('[data-search="group"]'), el.querySelector('[data-suggestions="group"]'), async (query) => {
			const result = await api.get('/plugins/ticketding/groups/search', { query });
			return (result.groups || []).map(g => ({ id: g.name, label: g.name, icon: 'fa-users', extra: String(g.memberCount) }));
		}, item => select('group', item.id, item.label));
	});
}

export async function forTopic(tid, onDone) {
	await open({
		apply: async (target) => {
			if (target) {
				await api.put(`/plugins/ticketding/topics/${tid}/assignee`, target);
			} else {
				await api.del(`/plugins/ticketding/topics/${tid}/assignee`, {});
			}
		},
		onDone,
	});
}

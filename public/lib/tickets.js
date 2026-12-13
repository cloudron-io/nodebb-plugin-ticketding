'use strict';

import * as api from 'api';
import * as alerts from 'alerts';
import * as translator from 'translator';

function selected() {
	return $('.ticketding-select:checked').map((_, el) => parseInt(el.value, 10)).get();
}

async function updateBulkBar() {
	const tids = selected();
	const bar = $('.ticketding-bulk');
	bar.toggleClass('d-none', !tids.length);
	bar.find('.ticketding-bulk-count').text(await translator.translate(`[[ticketding:dashboard.selected, ${tids.length}]]`));
	$('.ticketding-select-all').prop('checked', tids.length > 0 && tids.length === $('.ticketding-select').length);
}

async function bulk(tids, action, value) {
	const { results } = await api.post('/plugins/ticketding/tickets/bulk', { tids, action, value });
	const failed = results.filter(r => !r.ok);
	if (failed.length) {
		alerts.error(failed[0].error);
	}
	const okCount = results.length - failed.length;
	if (okCount) {
		alerts.success(await translator.translate(`[[ticketding:dashboard.bulk-done, ${okCount}]]`));
	}
	ajaxify.refresh();
}

async function assignDialog(tids) {
	const modal = await app.require('ticketding/assign-modal');
	await modal.open({
		apply: async (target) => {
			await bulk(tids, target ? 'assign' : 'unassign', target);
		},
	});
}

export function init() {
	if (window.jQuery && jQuery.fn.timeago) {
		$('.ticketding-dashboard .timeago').timeago();
	}

	$('.ticketding-filters').on('submit', function (e) {
		e.preventDefault();
		const params = new URLSearchParams();
		$(this).serializeArray().forEach(({ name, value }) => {
			if (value && !(name === 'queue' && value === 'all') && !(name === 'sort' && value === 'waiting')) {
				params.set(name, value);
			}
		});
		const qs = params.toString();
		ajaxify.go(`tickets${qs ? `?${qs}` : ''}`);
	});

	$('.ticketding-select-all').on('change', function () {
		$('.ticketding-select').prop('checked', this.checked);
		updateBulkBar();
	});
	$('.ticketding-select').on('change', updateBulkBar);

	$('.ticketding-bulk-status').on('change', function () {
		if (this.value) {
			bulk(selected(), 'status', this.value);
		}
	});
	$('[data-bulk]').on('click', function () {
		const action = this.getAttribute('data-bulk');
		const tids = selected();
		if (action === 'clear') {
			$('.ticketding-select, .ticketding-select-all').prop('checked', false);
			updateBulkBar();
		} else if (action === 'assign-me') {
			bulk(tids, 'assign', { type: 'user', id: app.user.uid });
		} else if (action === 'unassign') {
			bulk(tids, 'unassign');
		} else if (action === 'assign') {
			assignDialog(tids);
		}
	});

	$('[data-set-status]').on('click', function (e) {
		e.preventDefault();
		const tid = parseInt($(this).closest('[data-tid]').attr('data-tid'), 10);
		bulk([tid], 'status', this.getAttribute('data-set-status'));
	});
	$('.ticketding-row-assign').on('click', function () {
		const tid = parseInt($(this).closest('[data-tid]').attr('data-tid'), 10);
		assignDialog([tid]);
	});
}

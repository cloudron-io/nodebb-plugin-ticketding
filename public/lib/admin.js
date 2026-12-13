'use strict';

import { save, load } from 'settings';
import * as api from 'api';
import * as alerts from 'alerts';

const FORM = '.ticketding-settings';

async function showImportState() {
	const state = await api.get('/plugins/ticketding/import', {});
	$('.ticketding-import-state').text(JSON.stringify(state, null, 2));
}

export function init() {
	load('ticketding', $(FORM));
	showImportState().catch(alerts.error);

	$('#save').on('click', () => {
		save('ticketding', $(FORM));
	});

	$('#ticketding-run-automation').on('click', async () => {
		try {
			const result = await api.post('/plugins/ticketding/automation/run', {});
			if (result.busy) {
				alerts.alert({ type: 'info', message: 'Automation is already running, try again in a minute.' });
				return;
			}
			alerts.success(`Stale: ${result.stale.length}, closed: ${result.closed.length}, digests: ${result.digest}`);
		} catch (err) {
			alerts.error(err);
		}
	});

	$('[data-import]').on('click', async function () {
		const btn = $(this);
		btn.prop('disabled', true);
		try {
			const result = await api.post(`/plugins/ticketding/import/${btn.attr('data-import')}`, {});
			alerts.success(`Import done: ${JSON.stringify(result)}`);
			await showImportState();
		} catch (err) {
			alerts.error(err);
		} finally {
			btn.prop('disabled', false);
		}
	});
}

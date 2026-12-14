'use strict';

import { save, load } from 'settings';
import * as api from 'api';
import * as alerts from 'alerts';

const FORM = '.ticketding-settings';

const SOURCES = ['qanda', 'internalnotes'];
const watching = new Set();
let pollTimer;

const LABELS = { qanda: 'Q&A import', internalnotes: 'Internal notes import' };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function summary(source, s) {
	if (source === 'qanda') {
		const failed = s.failed ? `, ${s.failed} failed (see the NodeBB log)` : '';
		return `${s.imported} of ${plural(s.total, 'question', 'questions')} imported, ${s.solved} of them solved, ${s.skipped} already imported${failed}.`;
	}
	const resolved = [
		s.resolvedSkipped ? `${plural(s.resolvedSkipped, 'resolved assignment', 'resolved assignments')} left out` : '',
		s.resolvedCleared ? `${plural(s.resolvedCleared, 'resolved assignment', 'resolved assignments')} from an earlier import removed` : '',
	].filter(Boolean).join(', ');
	return `${plural(s.notes, 'note', 'notes')} and ${plural(s.assignments, 'assignment', 'assignments')} imported${resolved ? `; ${resolved}` : ''}.`;
}

function describe(source, s) {
	if (!s) {
		return 'Not run yet.';
	}
	const when = new Date(s.at || s.startedAt).toLocaleString();
	if (s.status === 'running') {
		return s.total ? `Importing: ${s.done} of ${s.total} done` : 'Starting';
	}
	if (s.status === 'failed') {
		return `Failed (${when}): ${s.error}`;
	}
	if (s.status === 'interrupted') {
		return `Stopped at ${s.done} of ${s.total}. Run it again; finished items are skipped.`;
	}
	return `Last run ${when}: ${summary(source, s)}`;
}

function render(state) {
	const running = SOURCES.some(source => state[source] && state[source].status === 'running');
	SOURCES.forEach((source) => {
		const s = state[source];
		const row = $(`.ticketding-import[data-source="${source}"]`);
		row.find('.ticketding-import-status').text(describe(source, s));
		const active = Boolean(s && s.status === 'running');
		const pct = active && s.total ? Math.round((s.done / s.total) * 100) : 0;
		row.find('.progress').toggleClass('d-none', !active);
		row.find('.progress-bar').css('width', `${pct}%`);
		row.find('[data-import]').prop('disabled', running);
	});
	return running;
}

async function poll() {
	clearTimeout(pollTimer);
	const state = await api.get('/plugins/ticketding/import', {});
	if (render(state)) {
		pollTimer = setTimeout(() => poll().catch(alerts.error), 1000);
		return;
	}
	watching.forEach((source) => {
		const s = state[source];
		if (s && s.status === 'done') {
			alerts.success(`${LABELS[source]} done: ${summary(source, s)}`);
		} else if (s) {
			alerts.error(describe(source, s));
		}
	});
	watching.clear();
}

export function init() {
	load('ticketding', $(FORM));
	poll().catch(alerts.error);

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
		const source = $(this).attr('data-import');
		$('[data-import]').prop('disabled', true);
		try {
			const result = await api.post(`/plugins/ticketding/import/${source}`, {});
			if (result.busy) {
				alerts.alert({ type: 'info', message: 'Another import is running, wait until it is done.' });
			} else {
				watching.add(source);
			}
		} catch (err) {
			alerts.error(err);
		}
		await poll();
	});
}

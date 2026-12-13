<div class="acp-page-container">
	<div class="d-flex border-bottom py-2 m-0 sticky-top acp-page-main-header align-items-center justify-content-between flex-wrap gap-2">
		<h4 class="fw-bold tracking-tight mb-0">Ticketding</h4>
		<button id="save" type="button" class="btn btn-primary btn-sm fw-semibold">Save changes</button>
	</div>

	<form role="form" class="ticketding-settings row g-4 pt-3">
		<div class="col-12 col-lg-6 d-flex flex-column gap-4">
			<div class="card p-3">
				<h5 class="fw-semibold">Ticket categories</h5>
				<p class="text-secondary small">New topics in these categories become tickets. Moving a topic into one turns it into a ticket; moving it out turns it back into a normal topic.</p>
				{{{ each categories }}}
				<div class="form-check" style="margin-left: {./indent}px;">
					<input class="form-check-input" type="checkbox" id="cid_{./cid}" name="cid_{./cid}">
					<label class="form-check-label" for="cid_{./cid}">{./name}</label>
				</div>
				{{{ end }}}
			</div>

			<div class="card p-3">
				<h5 class="fw-semibold">Staff</h5>
				<p class="text-secondary small">Staff can see internal notes, assign tickets, change status and use the dashboard. Administrators are always staff.</p>
				<div class="form-check form-switch mb-2">
					<input class="form-check-input" type="checkbox" id="allowGlobalMods" name="allowGlobalMods">
					<label class="form-check-label" for="allowGlobalMods">Global moderators are staff</label>
				</div>
				<div class="form-check form-switch">
					<input class="form-check-input" type="checkbox" id="allowCategoryMods" name="allowCategoryMods">
					<label class="form-check-label" for="allowCategoryMods">Moderators of a ticket category are staff</label>
				</div>
			</div>

			<div class="card p-3">
				<h5 class="fw-semibold">Answers and reopening</h5>
				<div class="form-check form-switch mb-2">
					<input class="form-check-input" type="checkbox" id="opCanAccept" name="opCanAccept">
					<label class="form-check-label" for="opCanAccept">The topic author can accept an answer</label>
				</div>
				<div class="form-check form-switch mb-2">
					<input class="form-check-input" type="checkbox" id="lockOnSolve" name="lockOnSolve">
					<label class="form-check-label" for="lockOnSolve">Lock the topic when it is solved</label>
				</div>
				<div class="form-check form-switch">
					<input class="form-check-input" type="checkbox" id="reopenOnReply" name="reopenOnReply">
					<label class="form-check-label" for="reopenOnReply">Reopen a solved or closed ticket when the author replies (unlocked topics only)</label>
				</div>
			</div>
		</div>

		<div class="col-12 col-lg-6 d-flex flex-column gap-4">
			<div class="card p-3">
				<h5 class="fw-semibold">Automation</h5>
				<p class="text-secondary small">Runs every hour. 0 turns a step off.</p>
				<div class="row g-3 mb-2">
					<div class="col-sm-6">
						<label class="form-label" for="staleAfterDays">Waiting → Stale after (days)</label>
						<input type="number" min="0" class="form-control" id="staleAfterDays" name="staleAfterDays" placeholder="7">
					</div>
					<div class="col-sm-6">
						<label class="form-label" for="closeAfterDays">Stale → Closed after (days)</label>
						<input type="number" min="0" class="form-control" id="closeAfterDays" name="closeAfterDays" placeholder="14">
					</div>
				</div>
				<div class="form-check form-switch mb-3">
					<input class="form-check-input" type="checkbox" id="lockOnClose" name="lockOnClose">
					<label class="form-check-label" for="lockOnClose">Lock the topic when it is closed</label>
				</div>
				<label class="form-label" for="staleReplyText">Reply posted when a ticket becomes stale</label>
				<textarea class="form-control mb-2" id="staleReplyText" name="staleReplyText" rows="3" placeholder="Empty: change the status without posting"></textarea>
				<label class="form-label" for="staleReplyUid">Post that reply as user ID</label>
				<input type="number" min="0" class="form-control mb-3" id="staleReplyUid" name="staleReplyUid" placeholder="1">
				<div>
					<button type="button" class="btn btn-outline-secondary btn-sm" id="ticketding-run-automation">Run automation now</button>
				</div>
			</div>

			<div class="card p-3">
				<h5 class="fw-semibold">Daily digest</h5>
				<div class="form-check form-switch mb-2">
					<input class="form-check-input" type="checkbox" id="digestEnabled" name="digestEnabled">
					<label class="form-check-label" for="digestEnabled">Send each staff member a list of tickets assigned to them that need attention</label>
				</div>
				<div class="row g-3">
					<div class="col-sm-6">
						<label class="form-label" for="digestHour">Hour (0–23)</label>
						<input type="number" min="0" max="23" class="form-control" id="digestHour" name="digestHour" placeholder="15">
					</div>
					<div class="col-sm-6">
						<label class="form-label" for="digestTimezone">Timezone</label>
						<input type="text" class="form-control" id="digestTimezone" name="digestTimezone" placeholder="Europe/Berlin">
					</div>
				</div>
			</div>

			<div class="card p-3">
				<h5 class="fw-semibold">Visibility</h5>
				<div class="form-check form-switch">
					<input class="form-check-input" type="checkbox" id="badgeForGuests" name="badgeForGuests">
					<label class="form-check-label" for="badgeForGuests">Show ticket status to guests</label>
				</div>
			</div>

			<div class="card p-3">
				<h5 class="fw-semibold">Import</h5>
				<p class="text-secondary small">Takes over data from nodebb-plugin-question-and-answer and nodebb-plugin-internalnotes. Every Q&amp;A question becomes a ticket, in any category. Both imports can run again; already imported data is skipped and the old plugins' data is not changed.</p>
				<div class="d-flex flex-column gap-3">
					<div class="ticketding-import" data-source="qanda">
						<div class="d-flex flex-wrap align-items-center gap-2">
							<button type="button" class="btn btn-outline-primary btn-sm" data-import="qanda">Import Q&amp;A questions</button>
							<span class="small text-secondary ticketding-import-status"></span>
						</div>
						<div class="progress mt-2 d-none" style="height: 6px;"><div class="progress-bar" style="width: 0%;"></div></div>
					</div>
					<div class="ticketding-import" data-source="internalnotes">
						<div class="d-flex flex-wrap align-items-center gap-2">
							<button type="button" class="btn btn-outline-primary btn-sm" data-import="internalnotes">Import internal notes and assignments</button>
							<span class="small text-secondary ticketding-import-status"></span>
						</div>
						<div class="progress mt-2 d-none" style="height: 6px;"><div class="progress-bar" style="width: 0%;"></div></div>
					</div>
				</div>
			</div>
		</div>
	</form>
</div>

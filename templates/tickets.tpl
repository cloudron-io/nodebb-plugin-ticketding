<div class="ticketding-dashboard d-flex flex-column gap-3 py-3">
	<div class="d-flex flex-wrap justify-content-between align-items-end gap-3">
		<div>
			<h1 class="fs-3 fw-semibold mb-1">{{{ if isStaffView }}}{{tx("ticketding:dashboard.title")}}{{{ else }}}{{tx("ticketding:dashboard.my-tickets")}}{{{ end }}}</h1>
			{{{ if !isStaffView }}}<p class="text-secondary mb-0">{{tx("ticketding:dashboard.my-tickets-intro")}}</p>{{{ end }}}
		</div>
		{{{ if isStaffView }}}
		<form class="ticketding-filters d-flex flex-wrap gap-2 align-items-center" role="search">
			<input type="hidden" name="queue" value="{params.queue}">
			<input type="hidden" name="status" value="{params.status}">
			<label class="visually-hidden" for="ticketding-q">{{tx("ticketding:dashboard.search")}}</label>
			<input id="ticketding-q" type="search" name="q" class="form-control form-control-sm" style="width: 220px;" value="{params.q}" placeholder="{{tx("ticketding:dashboard.search")}}">
			<label class="visually-hidden" for="ticketding-cid">{{tx("ticketding:dashboard.category")}}</label>
			<select id="ticketding-cid" name="cid" class="form-select form-select-sm w-auto">
				<option value="">{{tx("ticketding:dashboard.all-categories")}}</option>
				{{{ each categories }}}
				<option value="{./cid}" {{{ if ./selected }}}selected{{{ end }}}>{./name}</option>
				{{{ end }}}
			</select>
			<label class="visually-hidden" for="ticketding-sort">{{tx("ticketding:dashboard.sort")}}</label>
			<select id="ticketding-sort" name="sort" class="form-select form-select-sm w-auto">
				{{{ each sorts }}}
				<option value="{./id}" {{{ if ./selected }}}selected{{{ end }}}>{tx(./label)}</option>
				{{{ end }}}
			</select>
			<button type="submit" class="btn btn-sm btn-primary">{{tx("ticketding:dashboard.apply")}}</button>
		</form>
		{{{ end }}}
	</div>

	{{{ if isStaffView }}}
	<div class="d-flex flex-wrap gap-4 align-items-start">
		<nav class="ticketding-queues card p-2" aria-label="{{tx("ticketding:queues")}}">
			{{{ each queues }}}
			{{{ if ./separator }}}<hr class="my-2">{{{ end }}}
			<a class="ticketding-queue d-flex justify-content-between align-items-center text-decoration-none rounded px-2 py-2 {{{ if ./active }}}active{{{ end }}}" href="{config.relative_path}{./href}">
				<span>{tx(./label)}</span><span class="badge rounded-pill text-bg-light">{./count}</span>
			</a>
			{{{ end }}}
		</nav>

		<section class="ticketding-list flex-grow-1 d-flex flex-column gap-3" style="min-width: 0; flex-basis: 560px;">
			<div class="d-flex flex-wrap gap-2">
				{{{ each statusFilters }}}
				<a class="btn btn-sm rounded-pill {{{ if ./active }}}btn-dark{{{ else }}}btn-outline-secondary{{{ end }}}" href="{config.relative_path}{./href}">{tx(./label)}{{{ if ./hasCount }}} <strong class="ms-1">{./count}</strong>{{{ end }}}</a>
				{{{ end }}}
			</div>

			<div class="ticketding-bulk alert alert-primary d-none d-flex flex-wrap align-items-center gap-2 py-2 mb-0">
				<strong class="ticketding-bulk-count"></strong>
				<select class="form-select form-select-sm w-auto ticketding-bulk-status" aria-label="{{tx("ticketding:dashboard.set-status")}}">
					<option value="">{{tx("ticketding:dashboard.set-status")}}</option>
					{{{ each statuses }}}
					<option value="{./id}">{tx(./label)}</option>
					{{{ end }}}
				</select>
				<button type="button" class="btn btn-sm btn-ghost border" data-bulk="assign-me">{{tx("ticketding:dashboard.assign-me")}}</button>
				<button type="button" class="btn btn-sm btn-ghost border" data-bulk="assign">{{tx("ticketding:dashboard.assign")}}</button>
				<button type="button" class="btn btn-sm btn-ghost border" data-bulk="unassign">{{tx("ticketding:dashboard.unassign")}}</button>
				<button type="button" class="btn btn-sm btn-link" data-bulk="clear">{{tx("ticketding:dashboard.clear")}}</button>
			</div>

			{{{ if !tickets.length }}}
			<div class="alert alert-light border text-center py-4 mb-0">{{tx("ticketding:dashboard.empty")}}</div>
			{{{ else }}}
			<div class="table-responsive card">
				<table class="table table-hover align-middle mb-0 ticketding-table">
					<thead>
						<tr>
							<th scope="col" style="width: 1%;"><input type="checkbox" class="form-check-input ticketding-select-all" aria-label="{{tx("ticketding:dashboard.select-all")}}"></th>
							<th scope="col">{{tx("ticketding:dashboard.col-status")}}</th>
							<th scope="col">{{tx("ticketding:dashboard.col-ticket")}}</th>
							<th scope="col">{{tx("ticketding:dashboard.col-assignee")}}</th>
							<th scope="col" class="text-nowrap">{{tx("ticketding:dashboard.col-since")}}</th>
							<th scope="col">{{tx("ticketding:dashboard.col-activity")}}</th>
						</tr>
					</thead>
					<tbody>
						{{{ each tickets }}}
						<tr data-tid="{./tid}">
							<td><input type="checkbox" class="form-check-input ticketding-select" value="{./tid}" aria-label="{{tx("ticketding:dashboard.select")}}"></td>
							<td>
								{{{ if ./isTicket }}}
								<div class="dropdown">
									<button type="button" class="btn btn-sm p-0 border-0 dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false">
										<span class="badge ticketding-status ticketding-status-{./status}"><i class="fa {./statusIcon}"></i> {tx(./statusLabel)}</span>
									</button>
									<ul class="dropdown-menu">
										{{{ each statuses }}}
										<li><a class="dropdown-item" href="#" data-set-status="{./id}">{tx(./label)}</a></li>
										{{{ end }}}
									</ul>
								</div>
								{{{ else }}}
								<span class="badge ticketding-status ticketding-status-topic" title="{{tx("ticketding:status.topic-hint")}}"><i class="fa {./statusIcon}"></i> {tx(./statusLabel)}</span>
								{{{ end }}}
							</td>
							<td style="min-width: 260px;">
								<a class="fw-semibold text-reset" href="{config.relative_path}/topic/{./slug}">{./title}</a>
								<div class="small text-secondary">
									#{./tid} · {./author.username}
									{{{ if ./category }}} · {./category.name}{{{ end }}}
									· {{tx("ticketding:dashboard.replies", ./replies)}}
									{{{ if ./noteCount }}} · <i class="fa fa-note-sticky text-warning"></i> {./noteCount}{{{ end }}}
									{{{ if ./locked }}} · <i class="fa fa-lock"></i>{{{ end }}}
								</div>
							</td>
							<td class="text-nowrap">
								<button type="button" class="btn btn-sm btn-link text-reset p-0 text-decoration-none ticketding-row-assign">
									{{{ if ./assignee }}}
									{{{ if (./assignee.type == "group") }}}<i class="fa fa-users text-secondary"></i>{{{ else }}}<i class="fa fa-user text-secondary"></i>{{{ end }}}
									{./assignee.name}
									{{{ else }}}
									<span class="text-danger fw-semibold">{{tx("ticketding:dashboard.unassigned")}}</span>
									{{{ end }}}
								</button>
							</td>
							<td class="text-nowrap text-secondary"><span class="timeago" title="{./statusAtISO}"></span></td>
							<td class="text-nowrap text-secondary"><span class="timeago" title="{./lastposttimeISO}"></span></td>
						</tr>
						{{{ end }}}
					</tbody>
				</table>
			</div>
			{{{ end }}}
			<div class="small text-secondary">{{tx("ticketding:dashboard.total", total)}}</div>
			<!-- IMPORT partials/paginator.tpl -->
		</section>
	</div>
	{{{ else }}}
	{{{ if !tickets.length }}}
	<div class="alert alert-light border text-center py-4 mb-0">{{tx("ticketding:dashboard.empty")}}</div>
	{{{ else }}}
	<div class="card ticketding-my-tickets">
		<ul class="list-group list-group-flush">
			{{{ each tickets }}}
			<li class="list-group-item d-flex flex-wrap align-items-center gap-3 py-3 {{{ if ./needsReply }}}ticketding-needs-reply{{{ end }}}">
				<span class="badge ticketding-status ticketding-status-{./status}"><i class="fa {./statusIcon}"></i> {tx(./statusLabel)}</span>
				<a class="fw-semibold text-reset flex-grow-1" href="{config.relative_path}/topic/{./slug}">{./title}</a>
				{{{ if ./needsReply }}}<span class="small fw-semibold ticketding-reply-needed">{{tx("ticketding:dashboard.reply-needed")}}</span>{{{ end }}}
				<span class="small text-secondary timeago" title="{./lastposttimeISO}"></span>
			</li>
			{{{ end }}}
		</ul>
	</div>
	{{{ end }}}
	{{{ end }}}
</div>

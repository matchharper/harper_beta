-- Tables the app reads that are older than supabase/migrations: no migration creates them, so an evaluation without a
-- schema dump had none of them (the mail to a person failed on talent_opportunity_delivery, USER.md on
-- talent_context_write_requests). Structure only, read from the production catalog on 2026-12-24; no row of anyone's.
-- sql.ts reads it as any schema-only dump (--schema-sql). Not a migration: nothing applies it to a real database.

--
CREATE TABLE public.career_email_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    talent_message_id bigint,
    inbound_event_id uuid,
    reply_job_id uuid,
    direction text NOT NULL,
    mail_type text NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    from_email text,
    to_email text,
    subject text,
    body_text text,
    created_by text,
    occurred_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.career_email_messages ADD CONSTRAINT career_email_messages_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX career_email_messages_talent_message_uidx ON public.career_email_messages USING btree (talent_message_id) WHERE (talent_message_id IS NOT NULL);
CREATE UNIQUE INDEX career_email_messages_crm_broadcast_delivery_uidx ON public.career_email_messages USING btree (((metadata ->> 'crmBroadcastDeliveryId'::text))) WHERE ((mail_type = 'crm_broadcast'::text) AND (NULLIF(btrim((metadata ->> 'crmBroadcastDeliveryId'::text)), ''::text) IS NOT NULL));
--
CREATE TABLE public.career_email_onboarding_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lead_id uuid,
    local_id text,
    normalized_email_hash text,
    event_type text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.career_email_onboarding_events ADD CONSTRAINT career_email_onboarding_events_pkey PRIMARY KEY (id);
--
CREATE TABLE public.career_email_onboarding_leads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    normalized_email text NOT NULL,
    display_name text,
    local_id text,
    source text,
    abtest_type text DEFAULT 'career_landing_email_onboarding_v1'::text NOT NULL,
    variant text DEFAULT 'email_onboarding'::text NOT NULL,
    is_mobile boolean,
    country_lang text,
    page_path text,
    talent_id uuid,
    conversation_id uuid,
    reply_alias text,
    status text DEFAULT 'created'::text NOT NULL,
    step text DEFAULT 'created'::text NOT NULL,
    profile_links text[] DEFAULT '{}'::text[] NOT NULL,
    resume_text text,
    first_email_resend_id text,
    review_email_resend_id text,
    calendar_url text,
    first_email_sent_at timestamp with time zone,
    first_inbound_at timestamp with time zone,
    profile_received_at timestamp with time zone,
    profile_ingested_at timestamp with time zone,
    review_attempts integer DEFAULT 0 NOT NULL,
    review_locked_at timestamp with time zone,
    review_locked_by text,
    calendar_cta_sent_at timestamp with time zone,
    paused_at timestamp with time zone,
    converted_user_id uuid,
    converted_at timestamp with time zone,
    last_error text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    worker_target text DEFAULT 'vercel_queue'::text NOT NULL,
    queue_dispatched_at timestamp with time zone,
    queue_dispatch_error text
);
ALTER TABLE ONLY public.career_email_onboarding_leads ADD CONSTRAINT career_email_onboarding_leads_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX career_email_onboarding_leads_email_uidx ON public.career_email_onboarding_leads USING btree (normalized_email);
--
CREATE TABLE public.company_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid NOT NULL,
    role_id uuid,
    title text,
    last_message_at timestamp with time zone,
    last_message_id bigint,
    summary_cursor_message_id bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hidden_through_message_id bigint,
    team_id uuid,
    team_scope uuid[] DEFAULT '{}'::uuid[] NOT NULL
);
ALTER TABLE ONLY public.company_conversations ADD CONSTRAINT company_conversations_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX company_conversations_access_scope_uidx ON public.company_conversations USING btree (company_workspace_id, team_scope) WHERE (role_id IS NULL);
CREATE UNIQUE INDEX company_conversations_role_creation_uidx ON public.company_conversations USING btree (company_workspace_id, role_id) WHERE (role_id IS NOT NULL);
--
CREATE TABLE public.company_data (
    company_workspace_id uuid NOT NULL,
    total_funding_raised text,
    main_investors text,
    last_funding_stage text,
    last_funding_round_description text,
    search_query text,
    source_payload jsonb,
    searched_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    confidence numeric,
    last_news text,
    oneline text,
    estimated_average_salary text
);
ALTER TABLE ONLY public.company_data ADD CONSTRAINT company_data_pkey PRIMARY KEY (company_workspace_id);
--
CREATE TABLE public.company_db (
    id bigint NOT NULL,
    last_updated_at timestamp with time zone DEFAULT now() NOT NULL,
    linkedin_url text,
    name text,
    website_url text,
    description text,
    logo text,
    founded_year integer,
    location text,
    funding_url text,
    employee_count_range jsonb,
    specialities text DEFAULT '""'::text NOT NULL,
    related_links text[],
    investors text,
    short_description text,
    last_crunchbase_updated_at timestamp with time zone,
    crunchbase_information jsonb,
    linkedin_company_id bigint,
    harvestapi_information jsonb,
    last_harvestapi_updated_at timestamp with time zone,
    public_context jsonb DEFAULT '{}'::jsonb NOT NULL,
    public_facts_revision bigint DEFAULT 1 NOT NULL
);
ALTER TABLE ONLY public.company_db ADD CONSTRAINT organization_database_pkey PRIMARY KEY (id);
ALTER TABLE public.company_db ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX company_db_linkedin_company_id_uidx ON public.company_db USING btree (linkedin_company_id) WHERE (linkedin_company_id IS NOT NULL);
--
CREATE TABLE public.company_internal_roles (
    role_id uuid NOT NULL,
    request text,
    considerations jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    is_auto boolean DEFAULT true NOT NULL,
    questions jsonb,
    is_require_linkedin boolean DEFAULT false,
    is_require_resume boolean DEFAULT false,
    memory text,
    criteria jsonb DEFAULT '[]'::jsonb NOT NULL,
    max_pending_talents integer DEFAULT 10,
    role_status_changed_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
    is_company_first_search boolean DEFAULT true NOT NULL,
    is_promote boolean DEFAULT true NOT NULL,
    is_anonymous boolean DEFAULT false NOT NULL,
    intro_search_date text[] DEFAULT ARRAY['Mon'::text, 'Wed'::text, 'Fri'::text] NOT NULL,
    intro_search_time smallint DEFAULT 9 NOT NULL,
    is_harper_tailored_role boolean DEFAULT false NOT NULL,
    team_id uuid,
    promotion_demand jsonb,
    email_notifications_enabled boolean DEFAULT false NOT NULL,
    last_consumed_decision_id bigint,
    last_consumed_message_id bigint
);
ALTER TABLE ONLY public.company_internal_roles ADD CONSTRAINT company_internal_roles_pkey PRIMARY KEY (role_id);
--
CREATE TABLE public.company_messages (
    id bigint DEFAULT nextval('company_messages_id_seq'::regclass) NOT NULL,
    conversation_id uuid NOT NULL,
    company_workspace_id uuid NOT NULL,
    role_id uuid,
    company_user_id uuid,
    role text NOT NULL,
    content text NOT NULL,
    message_type text DEFAULT 'chat'::text NOT NULL,
    model text,
    status text DEFAULT 'completed'::text NOT NULL,
    mentions jsonb DEFAULT '[]'::jsonb NOT NULL,
    thinking_logs jsonb DEFAULT '[]'::jsonb NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    slack_thread_id uuid,
    slack_message_ts text,
    slack_user_id text
);
ALTER TABLE ONLY public.company_messages ADD CONSTRAINT company_messages_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX company_messages_agent_turn_message_uidx ON public.company_messages USING btree ((((metadata -> 'agentTurn'::text) ->> 'runId'::text)), (((metadata -> 'agentTurn'::text) ->> 'phase'::text)), (
CASE
    WHEN ((message_type = 'chat'::text) AND (((metadata -> 'agentTurn'::text) ->> 'phase'::text) = 'progress'::text)) THEN COALESCE(((metadata -> 'agentTurn'::text) ->> 'sequence'::text), '0'::text)
    ELSE '0'::text
END)) WHERE ((role = 'assistant'::text) AND (((metadata -> 'agentTurn'::text) ->> 'runId'::text) IS NOT NULL) AND (((metadata -> 'agentTurn'::text) ->> 'phase'::text) IS NOT NULL));
CREATE UNIQUE INDEX company_messages_slack_conversation_message_uidx ON public.company_messages USING btree (conversation_id, slack_thread_id, slack_message_ts) WHERE ((message_type = 'slack'::text) AND (slack_thread_id IS NOT NULL) AND (NULLIF(slack_message_ts, ''::text) IS NOT NULL));
CREATE UNIQUE INDEX company_message_email_reply_identity ON public.company_messages USING btree (((metadata ->> 'emailReplyJobId'::text)), role) WHERE ((metadata ->> 'emailReplyJobId'::text) IS NOT NULL);
CREATE UNIQUE INDEX company_messages_batch_part_uidx ON public.company_messages USING btree ((((metadata -> 'companyMessageBatch'::text) ->> 'batchId'::text)), (((metadata -> 'companyMessageBatch'::text) ->> 'ref'::text))) WHERE (((metadata -> 'companyMessageBatch'::text) ->> 'batchId'::text) IS NOT NULL);
CREATE UNIQUE INDEX company_messages_onboarding_submission_uidx ON public.company_messages USING btree (company_workspace_id, company_user_id, ((metadata ->> 'onboardingSubmissionId'::text))) WHERE ((role = 'user'::text) AND ((metadata ->> 'source'::text) = 'org_onboarding_company'::text) AND ((metadata ->> 'onboardingSubmissionId'::text) IS NOT NULL));
--
CREATE TABLE public.company_role_assignees (
    role_id uuid NOT NULL,
    company_user_id uuid NOT NULL
);
ALTER TABLE ONLY public.company_role_assignees ADD CONSTRAINT company_role_assignees_pkey PRIMARY KEY (role_id, company_user_id);
--
CREATE TABLE public.company_roles (
    role_id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid NOT NULL,
    name text NOT NULL,
    external_jd_url text,
    description text,
    information jsonb DEFAULT '{}'::jsonb,
    type text[] DEFAULT '{}'::text[] NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    priority smallint,
    source_type text DEFAULT 'internal'::text NOT NULL,
    source_provider text,
    source_job_id text,
    posted_at timestamp with time zone,
    expires_at timestamp with time zone,
    location_text text,
    work_mode text,
    salary_range text,
    seniority_level text,
    description_summary text,
    is_expired boolean DEFAULT false NOT NULL,
    request text,
    opportunity_search_tsv tsvector,
    salary_min numeric,
    salary_max numeric,
    salary_currency text,
    salary_period text,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    expired_at timestamp with time zone,
    country_code text,
    title_embedding vector(1536),
    title_embedding_text text,
    salary_is_predicted boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.company_roles ADD CONSTRAINT company_roles_pkey PRIMARY KEY (role_id);
CREATE UNIQUE INDEX company_roles_external_source_job_uidx ON public.company_roles USING btree (source_provider, source_job_id) WHERE ((source_type = 'external'::text) AND (source_provider IS NOT NULL) AND (source_job_id IS NOT NULL));
--
CREATE TABLE public.company_slack_channels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid NOT NULL,
    slack_channel_id text NOT NULL,
    slack_channel_name text,
    is_private boolean DEFAULT false NOT NULL,
    is_enabled boolean DEFAULT true NOT NULL,
    default_role_id uuid,
    respond_to_mentions boolean DEFAULT true NOT NULL,
    reply_to_harper_threads boolean DEFAULT true NOT NULL,
    notify_candidate_accepted boolean DEFAULT true NOT NULL,
    notify_candidate_rejected boolean DEFAULT true NOT NULL,
    notify_member_joined boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    slack_team_id text NOT NULL,
    worker_target text DEFAULT 'production'::text NOT NULL
);
ALTER TABLE ONLY public.company_slack_channels ADD CONSTRAINT company_slack_channels_company_workspace_id_slack_channel_i_key UNIQUE (company_workspace_id, slack_channel_id);
ALTER TABLE ONLY public.company_slack_channels ADD CONSTRAINT company_slack_channels_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX company_slack_channels_team_channel_uidx ON public.company_slack_channels USING btree (slack_team_id, slack_channel_id);
--
CREATE TABLE public.company_slack_integrations (
    company_workspace_id uuid NOT NULL,
    slack_team_id text NOT NULL,
    slack_team_name text,
    slack_channel_id text,
    slack_channel_name text,
    webhook_url_ciphertext text,
    installed_by_user_id uuid,
    connected_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_sent_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    notify_candidate_accepted boolean DEFAULT true NOT NULL,
    notify_candidate_rejected boolean DEFAULT true NOT NULL,
    notify_member_joined boolean DEFAULT true NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slack_app_id text,
    slack_bot_user_id text,
    bot_token_ciphertext text,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    status text DEFAULT 'legacy'::text NOT NULL,
    installed_at timestamp with time zone
);
ALTER TABLE ONLY public.company_slack_integrations ADD CONSTRAINT company_slack_integrations_pkey PRIMARY KEY (company_workspace_id);
--
CREATE TABLE public.company_slack_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel_id uuid NOT NULL,
    role_id uuid,
    slack_thread_ts text NOT NULL,
    created_by_harper boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.company_slack_threads ADD CONSTRAINT company_slack_threads_channel_id_slack_thread_ts_key UNIQUE (channel_id, slack_thread_ts);
ALTER TABLE ONLY public.company_slack_threads ADD CONSTRAINT company_slack_threads_pkey PRIMARY KEY (id);
--
CREATE TABLE public.company_talent_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid NOT NULL,
    role_id uuid NOT NULL,
    recommendation_id uuid NOT NULL,
    talent_id uuid NOT NULL,
    source_company_message_id bigint,
    expects_document boolean DEFAULT false NOT NULL,
    request_context text NOT NULL,
    workflow_status text DEFAULT 'queued'::text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    talent_source_message_id bigint,
    document_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    delivery_subject text,
    delivery_body text,
    draft_revision integer DEFAULT 0 NOT NULL,
    approved_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    intent text DEFAULT 'ordinary'::text NOT NULL,
    resume_stage text,
    response_disposition text,
    contact_kind text DEFAULT 'question'::text NOT NULL,
    in_reply_to_company_talent_relay_id uuid,
    contact_purpose text DEFAULT 'deliver'::text NOT NULL,
    followups_initialized_at timestamp with time zone,
    ops_only boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.company_talent_requests ADD CONSTRAINT company_talent_requests_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX company_talent_requests_reply_source_uidx ON public.company_talent_requests USING btree (source_company_message_id, in_reply_to_company_talent_relay_id) WHERE (in_reply_to_company_talent_relay_id IS NOT NULL);
CREATE UNIQUE INDEX company_talent_requests_source_message_target_uidx ON public.company_talent_requests USING btree (source_company_message_id, role_id, talent_id);
--
CREATE TABLE public.company_user_integrations (
    company_user_id uuid NOT NULL,
    provider text NOT NULL,
    composio_connected_account_id text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_synced_at timestamp with time zone,
    last_sync_window_end_at timestamp with time zone
);
ALTER TABLE ONLY public.company_user_integrations ADD CONSTRAINT company_user_integrations_composio_connected_account_id_key UNIQUE (composio_connected_account_id);
ALTER TABLE ONLY public.company_user_integrations ADD CONSTRAINT company_user_integrations_pkey PRIMARY KEY (company_user_id, provider);
--
CREATE TABLE public.company_user_workspace (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_user_id uuid NOT NULL,
    company_workspace_id uuid NOT NULL,
    authority text DEFAULT 'viewer'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    role text,
    access_scope text DEFAULT 'organization'::text NOT NULL,
    team_id uuid
);
ALTER TABLE ONLY public.company_user_workspace ADD CONSTRAINT company_user_workspace_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.company_user_workspace ADD CONSTRAINT company_user_workspace_unique UNIQUE (company_user_id, company_workspace_id);
--
CREATE TABLE public.company_users (
    user_id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email text,
    name text,
    profile_picture text,
    is_authenticated boolean DEFAULT false NOT NULL,
    company text,
    role text,
    location text,
    is_custom boolean DEFAULT false NOT NULL,
    company_description text,
    onboarding_completed_at timestamp with time zone,
    locale text,
    email_preferences jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.company_users ADD CONSTRAINT company_users_pkey PRIMARY KEY (user_id);
--
CREATE TABLE public.company_workspace (
    company_workspace_id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_name text NOT NULL,
    homepage_url text,
    linkedin_url text,
    logo_url text,
    company_description text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    company_db_id integer,
    career_url text,
    has_career_page boolean DEFAULT true NOT NULL,
    pitch text,
    brief text,
    is_scrape_original boolean DEFAULT false NOT NULL,
    is_internal boolean DEFAULT false NOT NULL,
    request text,
    test_score smallint DEFAULT '0'::smallint NOT NULL,
    published_name text,
    external_roles_enabled boolean DEFAULT true NOT NULL,
    billing_model text DEFAULT 'standard'::text NOT NULL,
    billing_started_at timestamp with time zone,
    billing_free_anchor_at timestamp with time zone,
    billing_reconciled_at timestamp with time zone,
    stripe_customer_id text,
    billing_checkout jsonb,
    signup_domain text,
    signup_state jsonb,
    locale text,
    is_reviewing boolean DEFAULT false NOT NULL,
    review_domain text,
    signup_notification jsonb,
    is_tailored_by_harper boolean DEFAULT false,
    estimated_search_score double precision,
    private_to_talent_id uuid
);
ALTER TABLE ONLY public.company_workspace ADD CONSTRAINT company_workspace_pkey PRIMARY KEY (company_workspace_id);
ALTER TABLE ONLY public.company_workspace ADD CONSTRAINT company_workspace_stripe_customer_id_key UNIQUE (stripe_customer_id);
--
CREATE TABLE public.company_workspace_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid NOT NULL,
    stripe_subscription_id text,
    stripe_price_id text,
    status text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    current_period_end timestamp with time zone,
    cancel_at timestamp with time zone,
    ended_at timestamp with time zone,
    assigned_role_id uuid,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    billing_interval text DEFAULT 'month'::text NOT NULL,
    source text DEFAULT 'stripe'::text NOT NULL,
    grant_request_id uuid,
    grant_metadata jsonb,
    subscription_slot_number integer DEFAULT 1 NOT NULL,
    subscription_cancel_at timestamp with time zone,
    billing_change jsonb
);
ALTER TABLE ONLY public.company_workspace_slots ADD CONSTRAINT company_workspace_slots_assigned_role_id_key UNIQUE (assigned_role_id);
ALTER TABLE ONLY public.company_workspace_slots ADD CONSTRAINT company_workspace_slots_id_company_workspace_id_key UNIQUE (id, company_workspace_id);
ALTER TABLE ONLY public.company_workspace_slots ADD CONSTRAINT company_workspace_slots_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.company_workspace_slots ADD CONSTRAINT company_workspace_subscription_slot_key UNIQUE (stripe_subscription_id, subscription_slot_number);
CREATE UNIQUE INDEX company_workspace_pending_billing_change_key ON public.company_workspace_slots USING btree (company_workspace_id) WHERE (billing_change IS NOT NULL);
--
CREATE TABLE public.contact_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    type text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    sent_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    locked_at timestamp with time zone,
    locked_by text,
    resend_email_id text,
    last_error text,
    role_id uuid,
    recommendation_id uuid,
    company_talent_request_id uuid,
    company_talent_relay_id uuid,
    worker_target text DEFAULT 'vercel_queue'::text NOT NULL,
    queue_dispatched_at timestamp with time zone,
    queue_dispatch_error text
);
ALTER TABLE ONLY public.contact_queue ADD CONSTRAINT contact_queue_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX contact_queue_crm_broadcast_recipient_uidx ON public.contact_queue USING btree (user_id, ((payload ->> 'crmBroadcastId'::text))) WHERE (type = 'crm_broadcast'::text);
CREATE UNIQUE INDEX contact_queue_legacy_user_type_uidx ON public.contact_queue USING btree (user_id, type) WHERE (type = ANY (ARRAY['career_signup_no_profile_submit'::text, 'career_profile_submitted_no_answer'::text, 'internal_recommendation_call_abandoned'::text]));
CREATE UNIQUE INDEX contact_queue_company_request_type_uidx ON public.contact_queue USING btree (company_talent_request_id, type) WHERE (company_talent_request_id IS NOT NULL);
CREATE UNIQUE INDEX contact_queue_internal_connection_recommendation_uidx ON public.contact_queue USING btree (type, recommendation_id) WHERE (type = 'internal_connection_confirmed'::text);
CREATE UNIQUE INDEX contact_queue_candidate_role_changed_transfer_uidx ON public.contact_queue USING btree (((payload ->> 'transferId'::text))) WHERE ((type = 'internal_candidate_role_changed'::text) AND (NULLIF((payload ->> 'transferId'::text), ''::text) IS NOT NULL));
CREATE UNIQUE INDEX contact_queue_company_talent_relay_delivery_uidx ON public.contact_queue USING btree (company_talent_relay_id, type) WHERE ((company_talent_relay_id IS NOT NULL) AND (type = 'company_contact_company_delivery'::text));
--
CREATE TABLE public.documents (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    title text,
    url text,
    markdown text,
    excerpt text,
    resource_key text,
    current_observation_id uuid,
    source_scope text DEFAULT 'unknown'::text NOT NULL,
    provenance jsonb DEFAULT '{}'::jsonb NOT NULL,
    fetch_lease_owner uuid,
    fetch_lease_until timestamp with time zone,
    last_attempt_at timestamp with time zone,
    last_successful_check_at timestamp with time zone,
    source_fetched_at timestamp with time zone
);
ALTER TABLE ONLY public.documents ADD CONSTRAINT documents_pkey PRIMARY KEY (id);
ALTER TABLE public.documents ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX documents_resource_key ON public.documents USING btree (resource_key) WHERE (resource_key IS NOT NULL);
--
CREATE TABLE public.email_inbound_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider text DEFAULT 'resend'::text NOT NULL,
    provider_event_id text,
    provider_email_id text NOT NULL,
    message_id text,
    from_email text,
    to_addresses text[] DEFAULT '{}'::text[] NOT NULL,
    cc_addresses text[] DEFAULT '{}'::text[] NOT NULL,
    subject text,
    received_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL
);
ALTER TABLE ONLY public.email_inbound_events ADD CONSTRAINT email_inbound_events_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.email_inbound_events ADD CONSTRAINT email_inbound_events_provider_provider_email_id_key UNIQUE (provider, provider_email_id);
CREATE UNIQUE INDEX email_inbound_events_provider_event_uidx ON public.email_inbound_events USING btree (provider, provider_event_id) WHERE (provider_event_id IS NOT NULL);
--
CREATE TABLE public.email_reply_aliases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    talent_id uuid,
    conversation_id uuid,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    company_talent_request_id uuid,
    company_user_id uuid,
    company_workspace_id uuid,
    company_conversation_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.email_reply_aliases ADD CONSTRAINT email_reply_aliases_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.email_reply_aliases ADD CONSTRAINT email_reply_aliases_token_hash_key UNIQUE (token_hash);
CREATE UNIQUE INDEX company_email_outbound_identity ON public.email_reply_aliases USING btree (((metadata ->> 'companyOutboundKey'::text))) WHERE ((company_user_id IS NOT NULL) AND ((metadata ->> 'companyOutboundKey'::text) IS NOT NULL));
CREATE UNIQUE INDEX email_reply_aliases_company_request_uidx ON public.email_reply_aliases USING btree (company_talent_request_id) WHERE (company_talent_request_id IS NOT NULL);
--
CREATE TABLE public.email_reply_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    inbound_event_id uuid NOT NULL,
    talent_id uuid,
    conversation_id uuid,
    user_message_id bigint,
    assistant_message_id bigint,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    locked_at timestamp with time zone,
    locked_by text,
    last_error text,
    skip_reason text,
    resend_email_id text,
    processed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    kind text DEFAULT 'reply'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    worker_target text DEFAULT 'vercel_queue'::text NOT NULL,
    queue_dispatched_at timestamp with time zone,
    queue_dispatch_error text
);
ALTER TABLE ONLY public.email_reply_jobs ADD CONSTRAINT email_reply_jobs_inbound_event_id_key UNIQUE (inbound_event_id);
ALTER TABLE ONLY public.email_reply_jobs ADD CONSTRAINT email_reply_jobs_pkey PRIMARY KEY (id);
--
CREATE TABLE public.llm_logs (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    source text NOT NULL,
    model text NOT NULL,
    estimated_cost_usd numeric(12,8) DEFAULT 0 NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    user_id uuid,
    cost_status text DEFAULT 'priced'::text NOT NULL
);
ALTER TABLE ONLY public.llm_logs ADD CONSTRAINT llm_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.llm_logs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
--
CREATE TABLE public.logs (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT gen_random_uuid(),
    type text,
    meta_data jsonb,
    is_mobile boolean
);
ALTER TABLE ONLY public.logs ADD CONSTRAINT logs_pkey PRIMARY KEY (id);
ALTER TABLE public.logs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX logs_test_fixture_talent_marker_uidx ON public.logs USING btree (user_id) WHERE ((type = 'analytics_excluded_test_fixture_talent'::text) AND (user_id IS NOT NULL));
--
CREATE TABLE public.meeting_availability (
    company_workspace_id uuid NOT NULL,
    company_user_id uuid NOT NULL,
    timezone text NOT NULL,
    weekly_rules jsonb DEFAULT '{}'::jsonb NOT NULL,
    date_overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.meeting_availability ADD CONSTRAINT meeting_availability_pkey PRIMARY KEY (company_workspace_id, company_user_id);
--
CREATE TABLE public.meeting_schedule_calendar_events (
    schedule_id uuid NOT NULL,
    organizer_company_user_id uuid NOT NULL,
    provider text DEFAULT 'google_calendar'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    external_event_id text,
    calendar_url text,
    conference_url text,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    calendar_owner jsonb,
    delivered_version bigint,
    lease_token uuid
);
ALTER TABLE ONLY public.meeting_schedule_calendar_events ADD CONSTRAINT meeting_schedule_calendar_events_pkey PRIMARY KEY (schedule_id);
--
CREATE TABLE public.meeting_schedule_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    schedule_id uuid NOT NULL,
    round_number integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    draft_blocker text,
    meeting_config_snapshot jsonb NOT NULL,
    additional_message jsonb,
    source_company_message_id bigint,
    version bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    public_token_hash text,
    invitation_expires_at timestamp with time zone,
    invitation_snapshot jsonb,
    candidate_options jsonb,
    selection_snapshot jsonb,
    submitted_at timestamp with time zone,
    delivery_queue_id uuid,
    followups_initialized_at timestamp with time zone
);
ALTER TABLE ONLY public.meeting_schedule_rounds ADD CONSTRAINT meeting_schedule_rounds_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.meeting_schedule_rounds ADD CONSTRAINT meeting_schedule_rounds_schedule_id_id_key UNIQUE (schedule_id, id);
ALTER TABLE ONLY public.meeting_schedule_rounds ADD CONSTRAINT meeting_schedule_rounds_schedule_id_round_number_key UNIQUE (schedule_id, round_number);
CREATE UNIQUE INDEX meeting_schedule_rounds_delivery_queue_uidx ON public.meeting_schedule_rounds USING btree (delivery_queue_id) WHERE (delivery_queue_id IS NOT NULL);
CREATE UNIQUE INDEX meeting_schedule_rounds_public_token_hash_uidx ON public.meeting_schedule_rounds USING btree (public_token_hash) WHERE (public_token_hash IS NOT NULL);
--
CREATE TABLE public.meeting_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_workspace_id uuid,
    role_id uuid,
    recommendation_id uuid,
    talent_id uuid NOT NULL,
    organizer_company_user_id uuid,
    status text DEFAULT 'preparing'::text NOT NULL,
    title text NOT NULL,
    duration_minutes integer DEFAULT 60,
    company_attendees jsonb DEFAULT '[]'::jsonb NOT NULL,
    active_round_id uuid,
    idempotency_key text NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    confirmed_start_at timestamp with time zone,
    confirmed_end_at timestamp with time zone,
    scheduling_source text DEFAULT 'harper'::text NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    timezone text DEFAULT 'Asia/Seoul'::text NOT NULL,
    source_refs jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_key text
);
ALTER TABLE ONLY public.meeting_schedules ADD CONSTRAINT meeting_schedules_idempotency_key_key UNIQUE (idempotency_key);
ALTER TABLE ONLY public.meeting_schedules ADD CONSTRAINT meeting_schedules_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX meeting_schedules_external_source ON public.meeting_schedules USING btree (talent_id, source_key) WHERE (scheduling_source = 'external'::text);
--
CREATE TABLE public.official_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_name text NOT NULL,
    role_title text NOT NULL,
    location text NOT NULL,
    vertical text NOT NULL,
    short_description text DEFAULT ''::text NOT NULL,
    company_description_markdown text DEFAULT ''::text NOT NULL,
    role_description_markdown text DEFAULT ''::text NOT NULL,
    compensation text,
    employment_type text,
    seniority text,
    company_logo_url text,
    company_website_url text,
    slug text NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    is_published boolean DEFAULT false NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    ashby_job_posting_id text,
    is_on_linkedin boolean DEFAULT false,
    source_company_name text,
    role_id uuid
);
ALTER TABLE ONLY public.official_jobs ADD CONSTRAINT official_jobs_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX official_jobs_slug_uidx ON public.official_jobs USING btree (slug);
CREATE UNIQUE INDEX official_jobs_ashby_job_posting_id_uidx ON public.official_jobs USING btree (ashby_job_posting_id) WHERE (ashby_job_posting_id IS NOT NULL);
--
CREATE TABLE public.opportunity_discovery_run (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid,
    conversation_id uuid,
    status text DEFAULT 'queued'::text NOT NULL,
    trigger text NOT NULL,
    run_mode text DEFAULT 'initial'::text NOT NULL,
    target_recommendation_count integer DEFAULT 10 NOT NULL,
    settings_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    trigger_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    user_brief jsonb DEFAULT '{}'::jsonb NOT NULL,
    query_plan jsonb DEFAULT '{}'::jsonb NOT NULL,
    coverage jsonb DEFAULT '{}'::jsonb NOT NULL,
    error_message text,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    message text,
    dedupe_key text,
    context_variant text DEFAULT 'talent_contexts'::text NOT NULL,
    behavior_context_version bigint,
    context_metrics jsonb DEFAULT '{}'::jsonb NOT NULL,
    elapsed_seconds numeric,
    lease_token uuid,
    lease_heartbeat_at timestamp with time zone,
    last_progress_at timestamp with time zone,
    not_before timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.opportunity_discovery_run ADD CONSTRAINT opportunity_discovery_run_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX opportunity_discovery_run_active_periodic_talent_uidx ON public.opportunity_discovery_run USING btree (talent_id) WHERE ((talent_id IS NOT NULL) AND (trigger = 'periodic_refresh_due'::text) AND (status = ANY (ARRAY['queued'::text, 'running'::text])));
CREATE UNIQUE INDEX opportunity_matching_refresh_pending_talent_idx ON public.opportunity_discovery_run USING btree (talent_id) WHERE ((trigger = 'matching_refresh'::text) AND (status = 'queued'::text));
CREATE UNIQUE INDEX opportunity_discovery_run_dedupe_key_uidx ON public.opportunity_discovery_run USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);
--
CREATE TABLE public.talent_activity_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    conversation_id uuid,
    message_id bigint,
    source text DEFAULT 'system'::text NOT NULL,
    event_type text NOT NULL,
    summary text NOT NULL,
    impact_level text DEFAULT 'low'::text NOT NULL,
    changed_domains text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_activity_events ADD CONSTRAINT talent_activity_events_pkey PRIMARY KEY (id);
--
CREATE TABLE public.talent_behavior_context_changes (
    id bigint NOT NULL,
    talent_id uuid NOT NULL,
    source_type text NOT NULL,
    source_id text NOT NULL,
    operation text NOT NULL,
    changed_fields text[] DEFAULT '{}'::text[] NOT NULL,
    occurred_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    change_summary text DEFAULT ''::text NOT NULL
);
ALTER TABLE ONLY public.talent_behavior_context_changes ADD CONSTRAINT talent_behavior_context_changes_idempotency_key_key UNIQUE (idempotency_key);
ALTER TABLE ONLY public.talent_behavior_context_changes ADD CONSTRAINT talent_behavior_context_changes_pkey PRIMARY KEY (id);
ALTER TABLE public.talent_behavior_context_changes ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
--
CREATE TABLE public.talent_behavior_contexts (
    talent_id uuid NOT NULL,
    context_text text DEFAULT ''::text NOT NULL,
    context_version bigint DEFAULT 0 NOT NULL,
    context_hash text DEFAULT ''::text NOT NULL,
    last_consumed_change_id bigint DEFAULT 0 NOT NULL,
    last_evaluated_at timestamp with time zone,
    last_changed_at timestamp with time zone,
    builder_version text DEFAULT 'behavior_context_lines_v1'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_behavior_contexts ADD CONSTRAINT talent_behavior_contexts_pkey PRIMARY KEY (talent_id);
--
CREATE TABLE public.talent_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    conversation_id uuid,
    kind text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    state jsonb DEFAULT '{}'::jsonb NOT NULL,
    started_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_active_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_calls ADD CONSTRAINT talent_calls_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_calls_one_pending_internal_opportunity_request_uidx ON public.talent_calls USING btree (user_id, kind, ((state ->> 'opportunityId'::text))) WHERE ((kind = 'internal_opportunity_request'::text) AND (status = ANY (ARRAY['pending'::text, 'active'::text])) AND ((state ->> 'opportunityId'::text) IS NOT NULL));
CREATE UNIQUE INDEX talent_calls_one_active_career_onboarding_uidx ON public.talent_calls USING btree (user_id, kind) WHERE ((kind = 'career_onboarding'::text) AND (status = 'active'::text));
CREATE UNIQUE INDEX talent_calls_one_open_internal_opportunity_request_per_user_uid ON public.talent_calls USING btree (user_id, kind) WHERE ((kind = 'internal_opportunity_request'::text) AND (status = ANY (ARRAY['pending'::text, 'active'::text])));
--
CREATE TABLE public.talent_company_follow (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    conversation_id uuid,
    company_db_id integer,
    company_workspace_id uuid,
    source text DEFAULT 'watchlist'::text NOT NULL,
    tracking_summary text,
    discovery_channel_summary text,
    followed_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    unfollowed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    scope text DEFAULT 'company'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    instruction text DEFAULT ''::text NOT NULL,
    scan_state jsonb DEFAULT '{}'::jsonb NOT NULL,
    company_name text,
    scope_key text
);
ALTER TABLE ONLY public.talent_company_follow ADD CONSTRAINT talent_company_follow_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_company_follow_scope ON public.talent_company_follow USING btree (talent_id, scope_key);
--
CREATE TABLE public.talent_context_write_requests (
    talent_id uuid NOT NULL,
    request_id text NOT NULL,
    response jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.talent_context_write_requests ADD CONSTRAINT talent_context_write_requests_pkey PRIMARY KEY (talent_id, request_id);
--
CREATE TABLE public.talent_contexts (
    id bigint NOT NULL,
    talent_id uuid NOT NULL,
    ref bigint NOT NULL,
    collection text NOT NULL,
    label text,
    key text,
    content text NOT NULL,
    source_refs jsonb DEFAULT '[]'::jsonb NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    embedding halfvec(1536),
    embedding_model text,
    embedding_content_hash text,
    embedding_updated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    importance smallint,
    company_workspace_id uuid
);
ALTER TABLE ONLY public.talent_contexts ADD CONSTRAINT talent_contexts_pkey PRIMARY KEY (id);
ALTER TABLE public.talent_contexts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX talent_contexts_talent_ref_uidx ON public.talent_contexts USING btree (talent_id, ref);
CREATE UNIQUE INDEX talent_contexts_active_key_uidx ON public.talent_contexts USING btree (talent_id, key) WHERE ((collection = 'brief'::text) AND (key IS NOT NULL) AND (deleted_at IS NULL));
--
CREATE TABLE public.talent_conversation_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    from_message_id bigint,
    to_message_id bigint NOT NULL,
    message_count integer DEFAULT 0 NOT NULL,
    source_char_count integer DEFAULT 0 NOT NULL,
    summary_text text DEFAULT ''::text NOT NULL,
    summary_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    segment_summary text DEFAULT ''::text NOT NULL
);
ALTER TABLE ONLY public.talent_conversation_summaries ADD CONSTRAINT talent_conversation_summaries_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_conversation_summaries_to_message_uidx ON public.talent_conversation_summaries USING btree (conversation_id, to_message_id);
--
CREATE TABLE public.talent_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    stage text DEFAULT 'profile'::text NOT NULL,
    relief_nudge_sent boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    profile_ingestion_status text,
    profile_ingestion_error text,
    profile_ingestion_updated_at timestamp with time zone,
    career_coaching_activity_message_id bigint,
    career_history_revision uuid DEFAULT gen_random_uuid() NOT NULL,
    career_history_max_id bigint DEFAULT 0 NOT NULL
);
ALTER TABLE ONLY public.talent_conversations ADD CONSTRAINT talent_conversations_pkey PRIMARY KEY (id);
--
CREATE TABLE public.talent_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    kind text DEFAULT 'document'::text NOT NULL,
    file_name text NOT NULL,
    storage_path text,
    content_type text,
    size_bytes bigint,
    extracted_text text,
    is_public boolean DEFAULT false NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    content_sha256 text,
    is_deleted boolean DEFAULT false NOT NULL,
    origin_type text,
    origin_id text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    structured_content jsonb,
    revision integer DEFAULT 1 NOT NULL,
    description text
);
ALTER TABLE ONLY public.talent_documents ADD CONSTRAINT talent_documents_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.talent_documents ADD CONSTRAINT talent_documents_storage_path_key UNIQUE (storage_path);
ALTER TABLE ONLY public.talent_documents ADD CONSTRAINT talent_documents_talent_origin_identity_key UNIQUE (talent_id, origin_type, origin_id);
CREATE UNIQUE INDEX talent_documents_one_primary_resume_idx ON public.talent_documents USING btree (talent_id) WHERE ((kind = 'resume'::text) AND is_primary);
--
CREATE TABLE public.talent_educations (
    id bigint NOT NULL,
    talent_id uuid NOT NULL,
    school text,
    degree text,
    field text,
    start_date date,
    end_date date,
    url text,
    memo text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    description text
);
ALTER TABLE ONLY public.talent_educations ADD CONSTRAINT talent_educations_pkey PRIMARY KEY (id);
ALTER TABLE public.talent_educations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
--
CREATE TABLE public.talent_experiences (
    id bigint NOT NULL,
    talent_id uuid NOT NULL,
    role text,
    description text,
    start_date date,
    end_date date,
    months integer,
    company_name text,
    company_location text,
    memo text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    company_logo text,
    company_id text,
    company_link text,
    employment_type text
);
ALTER TABLE ONLY public.talent_experiences ADD CONSTRAINT talent_experiences_pkey PRIMARY KEY (id);
ALTER TABLE public.talent_experiences ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
--
CREATE TABLE public.talent_external_fit (
    talent_id uuid NOT NULL,
    role_id uuid NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    behavior_context_version bigint,
    evaluations jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE UNIQUE INDEX talent_external_fit_talent_role_uidx ON public.talent_external_fit USING btree (talent_id, role_id);
--
CREATE TABLE public.talent_extras (
    talent_id uuid NOT NULL,
    content jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.talent_extras ADD CONSTRAINT talent_extras_pkey PRIMARY KEY (talent_id);
--
CREATE TABLE public.talent_insights (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_updated_at timestamp with time zone DEFAULT now(),
    talent_id uuid DEFAULT gen_random_uuid(),
    content jsonb
);
ALTER TABLE ONLY public.talent_insights ADD CONSTRAINT talent_insights_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.talent_insights ADD CONSTRAINT talent_insights_talent_id_key UNIQUE (talent_id);
ALTER TABLE public.talent_insights ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX talent_insights_talent_id_uidx ON public.talent_insights USING btree (talent_id) WHERE (talent_id IS NOT NULL);
--
CREATE TABLE public.talent_integrations (
    talent_id uuid NOT NULL,
    provider text NOT NULL,
    composio_connected_account_id text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    career_read_revision uuid DEFAULT gen_random_uuid() NOT NULL,
    career_mail_sync jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.talent_integrations ADD CONSTRAINT talent_integrations_composio_connected_account_id_key UNIQUE (composio_connected_account_id);
ALTER TABLE ONLY public.talent_integrations ADD CONSTRAINT talent_integrations_pkey PRIMARY KEY (talent_id, provider);
--
CREATE TABLE public.talent_messages (
    id bigint NOT NULL,
    conversation_id uuid,
    user_id uuid NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    message_type text DEFAULT 'chat'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    thinking_logs jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_mobile boolean,
    payload jsonb
);
ALTER TABLE ONLY public.talent_messages ADD CONSTRAINT talent_messages_pkey PRIMARY KEY (id);
ALTER TABLE public.talent_messages ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
CREATE UNIQUE INDEX talent_messages_one_open_coaching_activity_idx ON public.talent_messages USING btree (conversation_id) WHERE ((message_type = 'career_coaching_activity'::text) AND ((payload ->> 'status'::text) = ANY (ARRAY['suggested'::text, 'active'::text])));
CREATE UNIQUE INDEX talent_messages_career_form_request ON public.talent_messages USING btree (user_id, conversation_id, message_type, ((payload ->> 'requestId'::text))) WHERE ((message_type = ANY (ARRAY['career_form'::text, 'career_form_presentation'::text, 'career_form_response'::text])) AND ((payload ->> 'requestId'::text) IS NOT NULL));
CREATE UNIQUE INDEX talent_messages_career_form_revision ON public.talent_messages USING btree (user_id, conversation_id, (((payload ->> 'formId'::text))::bigint), (((payload ->> 'revision'::text))::integer)) WHERE (message_type = 'career_form'::text);
--
CREATE TABLE public.talent_opportunity_chat_preview (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    assistant_message_id bigint NOT NULL,
    discovery_run_id uuid NOT NULL,
    recommendation_id uuid NOT NULL,
    rank integer NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_opportunity_chat_preview ADD CONSTRAINT talent_opportunity_chat_preview_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_opportunity_chat_preview_message_rank_uidx ON public.talent_opportunity_chat_preview USING btree (assistant_message_id, rank);
--
CREATE TABLE public.talent_opportunity_delivery (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    discovery_run_id uuid NOT NULL,
    channel text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    sent_at timestamp with time zone,
    error_message text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_opportunity_delivery ADD CONSTRAINT talent_opportunity_delivery_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX career_agent_email_per_run ON public.talent_opportunity_delivery USING btree (discovery_run_id, channel) WHERE ((payload ->> 'runContract'::text) = 'career_agent_v1'::text);
--
CREATE TABLE public.talent_opportunity_fit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    score integer,
    label text,
    reason text DEFAULT ''::text NOT NULL,
    reevaluation_criteria jsonb,
    human_label text,
    human_reason text,
    human_reviewed_by text,
    human_reviewed_at timestamp with time zone,
    last_evaluated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    reevaluation_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    kind text,
    company_criteria_evaluations jsonb,
    behavior_context_version bigint,
    company_side_evaluation_metadata jsonb,
    history jsonb,
    recommend boolean DEFAULT false NOT NULL,
    role_fit text,
    candidate_fit text,
    company_fit text,
    fit_contract_version text,
    evaluated_stage smallint,
    stage_one_result text,
    missing_info text,
    candidate_reason text,
    company_reason text,
    input_fingerprint text,
    source_versions jsonb,
    model_manifest jsonb,
    evaluation_started_at timestamp with time zone,
    expires_at timestamp with time zone,
    decisions_assessment jsonb
);
ALTER TABLE ONLY public.talent_opportunity_fit ADD CONSTRAINT talent_opportunity_fit_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.talent_opportunity_fit ADD CONSTRAINT talent_opportunity_fit_unique_role UNIQUE (talent_id, opportunity_id);
--
CREATE TABLE public.talent_opportunity_recommendation (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    role_id uuid,
    kind text DEFAULT 'recommendation'::text NOT NULL,
    score numeric(6,5),
    rank integer,
    model_version text,
    feedback text,
    feedback_reason text,
    feedback_at timestamp with time zone,
    viewed_at timestamp with time zone,
    clicked_at timestamp with time zone,
    dismissed_at timestamp with time zone,
    recommended_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    opportunity_type text DEFAULT 'external_jd'::text NOT NULL,
    saved_stage text,
    discovery_run_id uuid,
    fit_summary text,
    fit_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    tradeoffs jsonb DEFAULT '[]'::jsonb NOT NULL,
    evidence jsonb DEFAULT '[]'::jsonb NOT NULL,
    preference_fit jsonb DEFAULT '{}'::jsonb NOT NULL,
    processed_stage text,
    talent_memo text,
    email_acceptance_confirmation jsonb DEFAULT '{}'::jsonb NOT NULL,
    external_experiment_run_id uuid,
    shared_material_id uuid,
    agent_introduction_root_id uuid,
    company_workspace_id uuid
);
ALTER TABLE ONLY public.talent_opportunity_recommendation ADD CONSTRAINT talent_opportunity_recommendation_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_opportunity_recommendation_run_role_uidx ON public.talent_opportunity_recommendation USING btree (discovery_run_id, role_id) WHERE (discovery_run_id IS NOT NULL);
CREATE UNIQUE INDEX external_recommendation_run_role_unique ON public.talent_opportunity_recommendation USING btree (external_experiment_run_id, role_id) WHERE (external_experiment_run_id IS NOT NULL);
--
CREATE TABLE public.talent_opportunity_tag (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    opportunity_id uuid,
    tag text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.talent_opportunity_tag ADD CONSTRAINT talent_opportunity_tag_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX talent_opportunity_tag_role_unique_lower_idx ON public.talent_opportunity_tag USING btree (talent_id, opportunity_id, lower(btrim(tag))) WHERE (opportunity_id IS NOT NULL);
CREATE UNIQUE INDEX talent_opportunity_tag_talent_unique_lower_idx ON public.talent_opportunity_tag USING btree (talent_id, lower(btrim(tag))) WHERE (opportunity_id IS NULL);
--
CREATE TABLE public.talent_progress (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    talent_id uuid NOT NULL,
    role_id uuid NOT NULL,
    recommendation_id uuid,
    text text NOT NULL,
    user_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'manual_note'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    company_user_id uuid,
    open_to_talent boolean DEFAULT false NOT NULL,
    open_to_company boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.talent_progress ADD CONSTRAINT talent_progress_pkey PRIMARY KEY (id);
CREATE UNIQUE INDEX matching_question_sent_delivery_ref_idx ON public.talent_progress USING btree (((metadata ->> 'deliveryId'::text)), ((metadata ->> 'ref'::text))) WHERE ((kind = 'matching_clarification_sent'::text) AND ((metadata ->> 'deliveryId'::text) IS NOT NULL));
CREATE UNIQUE INDEX talent_progress_candidate_requested_connection_uidx ON public.talent_progress USING btree (talent_id, role_id) WHERE ((kind = 'candidate_requested_connection'::text) AND ((metadata ->> 'withdrawnAt'::text) IS NULL));
CREATE UNIQUE INDEX talent_progress_reengagement_event_key_uidx ON public.talent_progress USING btree (((metadata ->> 'eventKey'::text))) WHERE ((kind = ANY (ARRAY['internal_process_reengagement_required'::text, 'internal_process_reengagement_requested'::text, 'internal_process_reengagement_response'::text, 'internal_process_reactivated'::text])) AND (NULLIF((metadata ->> 'eventKey'::text), ''::text) IS NOT NULL));
CREATE UNIQUE INDEX talent_progress_org_candidate_role_move_event_key_uidx ON public.talent_progress USING btree (((metadata ->> 'eventKey'::text))) WHERE ((kind = 'org_candidate_role_move'::text) AND (NULLIF((metadata ->> 'eventKey'::text), ''::text) IS NOT NULL));
CREATE UNIQUE INDEX matching_clarification_sent_run_ref_idx ON public.talent_progress USING btree (talent_id, ((metadata ->> 'discoveryRunId'::text)), ((metadata ->> 'ref'::text))) WHERE (kind = 'matching_clarification_sent'::text);
--
CREATE TABLE public.talent_role_activity (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recommendation_id uuid NOT NULL,
    kind text NOT NULL,
    content text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);
ALTER TABLE ONLY public.talent_role_activity ADD CONSTRAINT talent_role_activity_pkey PRIMARY KEY (id);
--
CREATE TABLE public.talent_setting (
    user_id uuid NOT NULL,
    profile_visibility text DEFAULT 'exceptional_only'::text NOT NULL,
    blocked_companies text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    engagement_types text[] DEFAULT '{}'::text[] NOT NULL,
    is_onboarding_done boolean DEFAULT false NOT NULL,
    recommendation_source_conversation_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    status_updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    preferred_locale text DEFAULT 'ko'::text NOT NULL,
    setting_locale text,
    career_read_revision uuid DEFAULT gen_random_uuid() NOT NULL,
    crm_broadcast_unsubscribed_at timestamp with time zone,
    onboarding_progress jsonb
);
ALTER TABLE ONLY public.talent_setting ADD CONSTRAINT talent_setting_pkey PRIMARY KEY (user_id);
--
CREATE TABLE public.talent_users (
    user_id uuid NOT NULL,
    email text,
    name text,
    profile_picture text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    resume_file_name text,
    resume_storage_path text,
    resume_text text,
    resume_links text[] DEFAULT '{}'::text[] NOT NULL,
    headline text,
    bio text,
    location text,
    last_logined_at timestamp with time zone,
    current_location text,
    phone_number text,
    deleted_at timestamp with time zone,
    deletion_reason_code text,
    deletion_reason_detail text,
    search_text text DEFAULT ''::text NOT NULL,
    search_tsv tsvector,
    career_context_revision uuid DEFAULT gen_random_uuid() NOT NULL,
    time_zone text
);
ALTER TABLE ONLY public.talent_users ADD CONSTRAINT talent_users_pkey PRIMARY KEY (user_id);
CREATE FUNCTION public.internal_opportunity_is_stage_tag(p_tag text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select btrim(coalesce(p_tag, '')) in (
    '내부:수락', '내부:아카이브', '내부:연결됨', '내부:최종오퍼',
    '내부:보류', '내부:연결대기', '내부:프로세스중단', '내부:거절'
  ) or btrim(coalesce(p_tag, '')) like '내부단계:%'
$function$;
CREATE FUNCTION public.match_talent_context_memories(p_talent_id uuid, p_query_embedding vector, p_match_count integer DEFAULT 12, p_embedding_model text DEFAULT 'text-embedding-3-small'::text)
 RETURNS TABLE(id bigint, ref bigint, talent_id uuid, collection text, label text, key text, content text, importance smallint, source_refs jsonb, revision bigint, created_at timestamp with time zone, updated_at timestamp with time zone, score double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    c.id,
    c.ref,
    c.talent_id,
    c.collection,
    c.label,
    c.key,
    c.content,
    c.importance,
    c.source_refs,
    c.revision,
    c.created_at,
    c.updated_at,
    1 - (c.embedding <=> p_query_embedding) as score
  from public.talent_contexts c
  where c.talent_id = p_talent_id
    and c.collection = 'memory'
    and c.deleted_at is null
    and c.embedding is not null
    and c.embedding_model = p_embedding_model
  order by c.embedding <=> p_query_embedding, c.updated_at desc
  limit greatest(1, least(p_match_count, 40));
$function$;
CREATE FUNCTION public.upsert_talent_document_by_hash_v1(p_talent_id uuid, p_kind text, p_file_name text, p_storage_path text, p_content_type text, p_size_bytes bigint, p_content_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_document public.talent_documents%rowtype;
  v_created boolean := false;
begin
  perform 1
  from public.talent_users
  where user_id = p_talent_id
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'talent_user_not_found';
  end if;

  select * into v_document
  from public.talent_documents
  where talent_id = p_talent_id
    and kind = p_kind
    and content_sha256 = p_content_sha256
    and is_deleted = false
  order by created_at desc
  limit 1;

  if p_kind = 'resume' then
    update public.talent_documents
    set is_primary = false, is_public = false
    where talent_id = p_talent_id
      and kind = 'resume'
      and is_deleted = false
      and is_primary = true
      and (v_document.id is null or id <> v_document.id);
  end if;

  if v_document.id is null then
    insert into public.talent_documents (
      talent_id,
      kind,
      file_name,
      storage_path,
      content_type,
      size_bytes,
      content_sha256,
      is_public,
      is_primary,
      is_deleted
    ) values (
      p_talent_id,
      p_kind,
      p_file_name,
      p_storage_path,
      p_content_type,
      p_size_bytes,
      p_content_sha256,
      p_kind = 'resume',
      p_kind = 'resume',
      false
    ) returning * into v_document;
    v_created := true;
  elsif p_kind = 'resume' then
    update public.talent_documents
    set is_primary = true, is_public = true
    where id = v_document.id
      and is_deleted = false
    returning * into v_document;
  end if;

  if p_kind = 'resume' then
    update public.talent_users
    set
      resume_file_name = v_document.file_name,
      resume_storage_path = v_document.storage_path,
      resume_text = v_document.extracted_text,
      updated_at = now()
    where user_id = p_talent_id;
  end if;

  return jsonb_build_object(
    'created', v_created,
    'document', to_jsonb(v_document)
  );
end;
$function$;

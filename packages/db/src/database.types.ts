
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "adjustments": {
                  Row: {
                    "amount_cents": number,"billing_run_id": string,"created_at": string,"created_by": string | null,"id": string,"org_id": string,"reason": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"billing_run_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"org_id": string,"reason": string
                  }
                  Update: {
                    "amount_cents"?: number,"billing_run_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"org_id"?: string,"reason"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "adjustments_org_id_billing_run_id_fkey"
      columns: ["org_id","billing_run_id"]
isOneToOne: false
      referencedRelation: "billing_run_balances"
      referencedColumns: ["org_id","billing_run_id"]
    },{
      foreignKeyName: "adjustments_org_id_billing_run_id_fkey"
      columns: ["org_id","billing_run_id"]
isOneToOne: false
      referencedRelation: "billing_runs"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"agent_batches": {
                  Row: {
                    "agent": string,"created_at": string,"ended_at": string | null,"id": string,"requests": NonNullable<Json>,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent": string,"created_at"?: string,"ended_at"?: string | null,"id": string,"requests": NonNullable<Json>,"status"?: string
                  }
                  Update: {
                    "agent"?: string,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"requests"?: NonNullable<Json>,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"agent_drafts": {
                  Row: {
                    "agent": string,"created_at": string,"id": string,"kind": string,"org_id": string,"payload": NonNullable<Json>,"related_id": string | null,"reported_by": string | null,"result_id": string | null,"reviewed_at": string | null,"reviewed_by": string | null,"session_id": string | null,"source": string | null,"status": string,"summary": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent": string,"created_at"?: string,"id"?: string,"kind": string,"org_id": string,"payload"?: NonNullable<Json>,"related_id"?: string | null,"reported_by"?: string | null,"result_id"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"session_id"?: string | null,"source"?: string | null,"status"?: string,"summary": string
                  }
                  Update: {
                    "agent"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"org_id"?: string,"payload"?: NonNullable<Json>,"related_id"?: string | null,"reported_by"?: string | null,"result_id"?: string | null,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"session_id"?: string | null,"source"?: string | null,"status"?: string,"summary"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_drafts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agent_drafts_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "agent_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"agent_jobs": {
                  Row: {
                    "agent": string,"attempts": number,"created_at": string,"dedupe_key": string | null,"finished_at": string | null,"id": string,"input": NonNullable<Json>,"last_error": string | null,"org_id": string,"run_after": string,"session_id": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent": string,"attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"input": NonNullable<Json>,"last_error"?: string | null,"org_id": string,"run_after"?: string,"session_id"?: string | null,"status"?: string
                  }
                  Update: {
                    "agent"?: string,"attempts"?: number,"created_at"?: string,"dedupe_key"?: string | null,"finished_at"?: string | null,"id"?: string,"input"?: NonNullable<Json>,"last_error"?: string | null,"org_id"?: string,"run_after"?: string,"session_id"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_jobs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agent_jobs_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "agent_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"agent_sessions": {
                  Row: {
                    "agent": string,"channel": string,"cost_microusd": number,"created_at": string,"id": string,"input_tokens": number,"last_error": string | null,"messages": NonNullable<Json>,"org_id": string,"output_tokens": number,"status": string,"subject": string,"summary": string | null,"tool_calls": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent": string,"channel": string,"cost_microusd"?: number,"created_at"?: string,"id"?: string,"input_tokens"?: number,"last_error"?: string | null,"messages"?: NonNullable<Json>,"org_id": string,"output_tokens"?: number,"status"?: string,"subject": string,"summary"?: string | null,"tool_calls"?: number,"updated_at"?: string
                  }
                  Update: {
                    "agent"?: string,"channel"?: string,"cost_microusd"?: number,"created_at"?: string,"id"?: string,"input_tokens"?: number,"last_error"?: string | null,"messages"?: NonNullable<Json>,"org_id"?: string,"output_tokens"?: number,"status"?: string,"subject"?: string,"summary"?: string | null,"tool_calls"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_sessions_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"agent_usage": {
                  Row: {
                    "agent": string,"at": string,"batch": boolean,"cache_read_tokens": number,"cache_write_tokens": number,"cost_microusd": number,"counted_tokens": number,"id": number,"input_tokens": number,"model": string,"org_id": string,"output_tokens": number,"session_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agent": string,"at"?: string,"batch"?: boolean,"cache_read_tokens"?: number,"cache_write_tokens"?: number,"cost_microusd": number,"counted_tokens": number,"id"?: never,"input_tokens"?: number,"model": string,"org_id": string,"output_tokens"?: number,"session_id"?: string | null
                  }
                  Update: {
                    "agent"?: string,"at"?: string,"batch"?: boolean,"cache_read_tokens"?: number,"cache_write_tokens"?: number,"cost_microusd"?: number,"counted_tokens"?: number,"id"?: never,"input_tokens"?: number,"model"?: string,"org_id"?: string,"output_tokens"?: number,"session_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "agent_usage_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "agent_usage_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "agent_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"actor": string,"at": string,"diff": Json | null,"entity": string,"entity_id": string | null,"id": number,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor": string,"at"?: string,"diff"?: Json | null,"entity": string,"entity_id"?: string | null,"id"?: never,"org_id": string
                  }
                  Update: {
                    "action"?: string,"actor"?: string,"at"?: string,"diff"?: Json | null,"entity"?: string,"entity_id"?: string | null,"id"?: never,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"billing_policies": {
                  Row: {
                    "created_at": string,"current_version_id": string | null,"id": string,"is_preset": boolean,"name": string,"org_id": string,"preset_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"current_version_id"?: string | null,"id"?: string,"is_preset"?: boolean,"name": string,"org_id": string,"preset_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"current_version_id"?: string | null,"id"?: string,"is_preset"?: boolean,"name"?: string,"org_id"?: string,"preset_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_policies_org_id_current_version_id_fkey"
      columns: ["org_id","current_version_id"]
isOneToOne: false
      referencedRelation: "billing_policy_versions"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "billing_policies_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"billing_policy_versions": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"created_by": string | null,"id": string,"org_id": string,"policy_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "config": NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"org_id": string,"policy_id": string,"version": number
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"org_id"?: string,"policy_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_policy_versions_org_id_policy_id_fkey"
      columns: ["org_id","policy_id"]
isOneToOne: false
      referencedRelation: "billing_policies"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"billing_runs": {
                  Row: {
                    "contract_id": string,"created_at": string,"due_on": string | null,"engine_version": string,"id": string,"input": NonNullable<Json>,"issued_at": string | null,"number": number | null,"org_id": string,"period_end": string,"period_start": string,"result": NonNullable<Json>,"status": Database["public"]['Enums']["billing_run_status"],"total_cents": number,"void_reason": string | null,"voided_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "contract_id": string,"created_at"?: string,"due_on"?: string | null,"engine_version": string,"id"?: string,"input": NonNullable<Json>,"issued_at"?: string | null,"number"?: number | null,"org_id": string,"period_end": string,"period_start": string,"result": NonNullable<Json>,"status"?: Database["public"]['Enums']["billing_run_status"],"total_cents": number,"void_reason"?: string | null,"voided_at"?: string | null
                  }
                  Update: {
                    "contract_id"?: string,"created_at"?: string,"due_on"?: string | null,"engine_version"?: string,"id"?: string,"input"?: NonNullable<Json>,"issued_at"?: string | null,"number"?: number | null,"org_id"?: string,"period_end"?: string,"period_start"?: string,"result"?: NonNullable<Json>,"status"?: Database["public"]['Enums']["billing_run_status"],"total_cents"?: number,"void_reason"?: string | null,"voided_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    }
                  ]
                },"contract_machines": {
                  Row: {
                    "contract_id": string,"id": string,"machine_id": string,"off_rent_at": string | null,"on_rent_at": string,"org_id": string,"policy_snapshot": Json | null,"rate_overrides": Json | null,"slot": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "contract_id": string,"id"?: string,"machine_id": string,"off_rent_at"?: string | null,"on_rent_at": string,"org_id": string,"policy_snapshot"?: Json | null,"rate_overrides"?: Json | null,"slot"?: string | null
                  }
                  Update: {
                    "contract_id"?: string,"id"?: string,"machine_id"?: string,"off_rent_at"?: string | null,"on_rent_at"?: string,"org_id"?: string,"policy_snapshot"?: Json | null,"rate_overrides"?: Json | null,"slot"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "contract_machines_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "contract_machines_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "contract_machines_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "contract_machines_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"contracts": {
                  Row: {
                    "billing_cadence": Database["public"]['Enums']["billing_cadence"] | null,"created_at": string,"customer_id": string,"end_at": string | null,"id": string,"notes": string | null,"org_id": string,"payment_terms_days": number | null,"policy_snapshot": NonNullable<Json>,"policy_version_id": string,"reference": string | null,"start_at": string,"status": Database["public"]['Enums']["contract_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "billing_cadence"?: Database["public"]['Enums']["billing_cadence"] | null,"created_at"?: string,"customer_id": string,"end_at"?: string | null,"id"?: string,"notes"?: string | null,"org_id": string,"payment_terms_days"?: number | null,"policy_snapshot": NonNullable<Json>,"policy_version_id": string,"reference"?: string | null,"start_at": string,"status"?: Database["public"]['Enums']["contract_status"]
                  }
                  Update: {
                    "billing_cadence"?: Database["public"]['Enums']["billing_cadence"] | null,"created_at"?: string,"customer_id"?: string,"end_at"?: string | null,"id"?: string,"notes"?: string | null,"org_id"?: string,"payment_terms_days"?: number | null,"policy_snapshot"?: NonNullable<Json>,"policy_version_id"?: string,"reference"?: string | null,"start_at"?: string,"status"?: Database["public"]['Enums']["contract_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "contracts_org_id_customer_id_fkey"
      columns: ["org_id","customer_id"]
isOneToOne: false
      referencedRelation: "customers"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "contracts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "contracts_org_id_policy_version_id_fkey"
      columns: ["org_id","policy_version_id"]
isOneToOne: false
      referencedRelation: "billing_policy_versions"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"customers": {
                  Row: {
                    "created_at": string,"email": string | null,"id": string,"name": string,"notes": string | null,"org_id": string,"phone_whatsapp": string | null,"tax_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"email"?: string | null,"id"?: string,"name": string,"notes"?: string | null,"org_id": string,"phone_whatsapp"?: string | null,"tax_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"email"?: string | null,"id"?: string,"name"?: string,"notes"?: string | null,"org_id"?: string,"phone_whatsapp"?: string | null,"tax_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "customers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"downtime_events": {
                  Row: {
                    "contract_id": string | null,"created_at": string,"customer_note": string | null,"customer_replied_at": string | null,"customer_status": Database["public"]['Enums']["confirmation_status"],"ended_at": string | null,"ended_by": string | null,"ended_received_at": string | null,"id": string,"machine_id": string,"notes": string | null,"org_id": string,"photo_path": string | null,"reason_code": string,"received_at": string,"reported_by": string | null,"source": Database["public"]['Enums']["downtime_source"],"started_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contract_id"?: string | null,"created_at"?: string,"customer_note"?: string | null,"customer_replied_at"?: string | null,"customer_status"?: Database["public"]['Enums']["confirmation_status"],"ended_at"?: string | null,"ended_by"?: string | null,"ended_received_at"?: string | null,"id"?: string,"machine_id": string,"notes"?: string | null,"org_id": string,"photo_path"?: string | null,"reason_code": string,"received_at"?: string,"reported_by"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"],"started_at": string
                  }
                  Update: {
                    "contract_id"?: string | null,"created_at"?: string,"customer_note"?: string | null,"customer_replied_at"?: string | null,"customer_status"?: Database["public"]['Enums']["confirmation_status"],"ended_at"?: string | null,"ended_by"?: string | null,"ended_received_at"?: string | null,"id"?: string,"machine_id"?: string,"notes"?: string | null,"org_id"?: string,"photo_path"?: string | null,"reason_code"?: string,"received_at"?: string,"reported_by"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"],"started_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "downtime_events_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "downtime_events_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "downtime_events_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "downtime_events_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "account": string | null,"amount_cents": number,"ccf_number": string | null,"created_at": string,"created_by": string | null,"fuel_log_id": string | null,"holder_name": string | null,"holder_user_id": string | null,"id": string,"machine_id": string | null,"maintenance_event_id": string | null,"notes": string | null,"org_id": string,"paid_at": string,"paid_with": Database["public"]['Enums']["expense_payment"],"part_order_id": string | null,"receipt_path": string | null,"source": Database["public"]['Enums']["money_source"] | null,"supplier": string | null,"supplier_tax_id": string | null,"transaction_ref": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account"?: string | null,"amount_cents": number,"ccf_number"?: string | null,"created_at"?: string,"created_by"?: string | null,"fuel_log_id"?: string | null,"holder_name"?: string | null,"holder_user_id"?: string | null,"id"?: string,"machine_id"?: string | null,"maintenance_event_id"?: string | null,"notes"?: string | null,"org_id": string,"paid_at": string,"paid_with": Database["public"]['Enums']["expense_payment"],"part_order_id"?: string | null,"receipt_path"?: string | null,"source"?: Database["public"]['Enums']["money_source"] | null,"supplier"?: string | null,"supplier_tax_id"?: string | null,"transaction_ref"?: string | null
                  }
                  Update: {
                    "account"?: string | null,"amount_cents"?: number,"ccf_number"?: string | null,"created_at"?: string,"created_by"?: string | null,"fuel_log_id"?: string | null,"holder_name"?: string | null,"holder_user_id"?: string | null,"id"?: string,"machine_id"?: string | null,"maintenance_event_id"?: string | null,"notes"?: string | null,"org_id"?: string,"paid_at"?: string,"paid_with"?: Database["public"]['Enums']["expense_payment"],"part_order_id"?: string | null,"receipt_path"?: string | null,"source"?: Database["public"]['Enums']["money_source"] | null,"supplier"?: string | null,"supplier_tax_id"?: string | null,"transaction_ref"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_org_id_fuel_log_id_fkey"
      columns: ["org_id","fuel_log_id"]
isOneToOne: false
      referencedRelation: "fuel_logs"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "expenses_org_id_holder_user_id_fkey"
      columns: ["org_id","holder_user_id"]
isOneToOne: false
      referencedRelation: "org_members"
      referencedColumns: ["org_id","user_id"]
    },{
      foreignKeyName: "expenses_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "expenses_org_id_maintenance_event_id_fkey"
      columns: ["org_id","maintenance_event_id"]
isOneToOne: false
      referencedRelation: "maintenance_events"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "expenses_org_id_part_order_id_fkey"
      columns: ["org_id","part_order_id"]
isOneToOne: false
      referencedRelation: "part_orders"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"extras": {
                  Row: {
                    "charged_at": string | null,"code": string,"contract_id": string,"id": string,"kind": Database["public"]['Enums']["extra_kind"],"label": string | null,"machine_id": string | null,"org_id": string,"quantity": number | null,"unit": Database["public"]['Enums']["extra_unit"] | null,"unit_price_cents": number | null
                  }
                  ComputedFields: never
                  Insert: {
                    "charged_at"?: string | null,"code": string,"contract_id": string,"id"?: string,"kind": Database["public"]['Enums']["extra_kind"],"label"?: string | null,"machine_id"?: string | null,"org_id": string,"quantity"?: number | null,"unit"?: Database["public"]['Enums']["extra_unit"] | null,"unit_price_cents"?: number | null
                  }
                  Update: {
                    "charged_at"?: string | null,"code"?: string,"contract_id"?: string,"id"?: string,"kind"?: Database["public"]['Enums']["extra_kind"],"label"?: string | null,"machine_id"?: string | null,"org_id"?: string,"quantity"?: number | null,"unit"?: Database["public"]['Enums']["extra_unit"] | null,"unit_price_cents"?: number | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "extras_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "extras_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "extras_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "extras_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"fuel_logs": {
                  Row: {
                    "cost_cents": number | null,"created_at": string,"filled_at": string,"hour_meter": number | null,"id": string,"liters": number,"machine_id": string,"notes": string | null,"org_id": string,"received_at": string,"recorded_by": string | null,"source": Database["public"]['Enums']["downtime_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "cost_cents"?: number | null,"created_at"?: string,"filled_at": string,"hour_meter"?: number | null,"id"?: string,"liters": number,"machine_id": string,"notes"?: string | null,"org_id": string,"received_at"?: string,"recorded_by"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"]
                  }
                  Update: {
                    "cost_cents"?: number | null,"created_at"?: string,"filled_at"?: string,"hour_meter"?: number | null,"id"?: string,"liters"?: number,"machine_id"?: string,"notes"?: string | null,"org_id"?: string,"received_at"?: string,"recorded_by"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "fuel_logs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fuel_logs_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"fund_transfers": {
                  Row: {
                    "account": string | null,"amount_cents": number,"created_at": string,"created_by": string | null,"holder_name": string | null,"holder_user_id": string | null,"id": string,"notes": string | null,"org_id": string,"sent_at": string,"source": Database["public"]['Enums']["money_source"],"transaction_ref": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account"?: string | null,"amount_cents": number,"created_at"?: string,"created_by"?: string | null,"holder_name"?: string | null,"holder_user_id"?: string | null,"id"?: string,"notes"?: string | null,"org_id": string,"sent_at": string,"source": Database["public"]['Enums']["money_source"],"transaction_ref"?: string | null
                  }
                  Update: {
                    "account"?: string | null,"amount_cents"?: number,"created_at"?: string,"created_by"?: string | null,"holder_name"?: string | null,"holder_user_id"?: string | null,"id"?: string,"notes"?: string | null,"org_id"?: string,"sent_at"?: string,"source"?: Database["public"]['Enums']["money_source"],"transaction_ref"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "fund_transfers_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "fund_transfers_org_id_holder_user_id_fkey"
      columns: ["org_id","holder_user_id"]
isOneToOne: false
      referencedRelation: "org_members"
      referencedColumns: ["org_id","user_id"]
    }
                  ]
                },"holidays": {
                  Row: {
                    "date": string,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "date": string,"name": string,"org_id": string
                  }
                  Update: {
                    "date"?: string,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "holidays_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"inspection_items": {
                  Row: {
                    "created_at": string,"id": string,"item": string,"machine_id": string,"maintenance_event_id": string,"note": string | null,"org_id": string,"rating": Database["public"]['Enums']["inspection_rating"],"resolution_note": string | null,"resolved_at": string | null,"resolved_by": string | null,"resolved_by_event": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"item": string,"machine_id": string,"maintenance_event_id": string,"note"?: string | null,"org_id": string,"rating": Database["public"]['Enums']["inspection_rating"],"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"resolved_by_event"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"item"?: string,"machine_id"?: string,"maintenance_event_id"?: string,"note"?: string | null,"org_id"?: string,"rating"?: Database["public"]['Enums']["inspection_rating"],"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"resolved_by_event"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inspection_items_event_fk"
      columns: ["org_id","maintenance_event_id"]
isOneToOne: false
      referencedRelation: "maintenance_events"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "inspection_items_machine_fk"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "inspection_items_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inspection_items_resolved_by_event_fk"
      columns: ["org_id","resolved_by_event"]
isOneToOne: false
      referencedRelation: "maintenance_events"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"machine_categories": {
                  Row: {
                    "default_policy_id": string | null,"id": string,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "default_policy_id"?: string | null,"id"?: string,"name": string,"org_id": string
                  }
                  Update: {
                    "default_policy_id"?: string | null,"id"?: string,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "machine_categories_org_id_default_policy_id_fkey"
      columns: ["org_id","default_policy_id"]
isOneToOne: false
      referencedRelation: "billing_policies"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "machine_categories_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"machine_income": {
                  Row: {
                    "amount_cents": number,"created_at": string,"created_by": string | null,"id": string,"machine_id": string,"month": string,"notes": string | null,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"created_at"?: string,"created_by"?: string | null,"id"?: string,"machine_id": string,"month": string,"notes"?: string | null,"org_id": string
                  }
                  Update: {
                    "amount_cents"?: number,"created_at"?: string,"created_by"?: string | null,"id"?: string,"machine_id"?: string,"month"?: string,"notes"?: string | null,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "machine_income_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "machine_income_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"machines": {
                  Row: {
                    "category_id": string | null,"created_at": string,"id": string,"name": string,"org_id": string,"qr_token": string,"serial": string | null,"status": Database["public"]['Enums']["machine_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id"?: string | null,"created_at"?: string,"id"?: string,"name": string,"org_id": string,"qr_token"?: string,"serial"?: string | null,"status"?: Database["public"]['Enums']["machine_status"]
                  }
                  Update: {
                    "category_id"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"org_id"?: string,"qr_token"?: string,"serial"?: string | null,"status"?: Database["public"]['Enums']["machine_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "machines_org_id_category_id_fkey"
      columns: ["org_id","category_id"]
isOneToOne: false
      referencedRelation: "machine_categories"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "machines_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"maintenance_events": {
                  Row: {
                    "condition": Database["public"]['Enums']["machine_condition"] | null,"cost_cents": number | null,"created_at": string,"downtime_event_id": string | null,"hour_meter": number,"id": string,"kind": Database["public"]['Enums']["maintenance_kind"],"machine_id": string,"notes": string | null,"org_id": string,"performed_at": string,"photo_path": string | null,"recorded_by": string | null,"schedule_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "condition"?: Database["public"]['Enums']["machine_condition"] | null,"cost_cents"?: number | null,"created_at"?: string,"downtime_event_id"?: string | null,"hour_meter": number,"id"?: string,"kind"?: Database["public"]['Enums']["maintenance_kind"],"machine_id": string,"notes"?: string | null,"org_id": string,"performed_at": string,"photo_path"?: string | null,"recorded_by"?: string | null,"schedule_id"?: string | null
                  }
                  Update: {
                    "condition"?: Database["public"]['Enums']["machine_condition"] | null,"cost_cents"?: number | null,"created_at"?: string,"downtime_event_id"?: string | null,"hour_meter"?: number,"id"?: string,"kind"?: Database["public"]['Enums']["maintenance_kind"],"machine_id"?: string,"notes"?: string | null,"org_id"?: string,"performed_at"?: string,"photo_path"?: string | null,"recorded_by"?: string | null,"schedule_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_events_downtime_fk"
      columns: ["org_id","downtime_event_id"]
isOneToOne: false
      referencedRelation: "downtime_events"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "maintenance_events_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "maintenance_events_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "maintenance_events_org_id_schedule_id_fkey"
      columns: ["org_id","schedule_id"]
isOneToOne: false
      referencedRelation: "maintenance_schedules"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"maintenance_schedules": {
                  Row: {
                    "active": boolean,"category_id": string | null,"created_at": string,"due_soon_hours": number,"id": string,"interval_hours": number,"machine_id": string | null,"name": string,"org_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"category_id"?: string | null,"created_at"?: string,"due_soon_hours"?: number,"id"?: string,"interval_hours": number,"machine_id"?: string | null,"name": string,"org_id": string
                  }
                  Update: {
                    "active"?: boolean,"category_id"?: string | null,"created_at"?: string,"due_soon_hours"?: number,"id"?: string,"interval_hours"?: number,"machine_id"?: string | null,"name"?: string,"org_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_schedules_org_id_category_id_fkey"
      columns: ["org_id","category_id"]
isOneToOne: false
      referencedRelation: "machine_categories"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "maintenance_schedules_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "maintenance_schedules_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "attempts": number,"channel": Database["public"]['Enums']["notification_channel"],"created_at": string,"dedupe_key": string | null,"delivered_at": string | null,"id": string,"last_error": string | null,"org_id": string,"payload": NonNullable<Json>,"provider_message_id": string | null,"read_at": string | null,"related_id": string | null,"replied_at": string | null,"send_after": string,"sent_at": string | null,"status": Database["public"]['Enums']["notification_status"],"template": string,"to": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"channel": Database["public"]['Enums']["notification_channel"],"created_at"?: string,"dedupe_key"?: string | null,"delivered_at"?: string | null,"id"?: string,"last_error"?: string | null,"org_id": string,"payload"?: NonNullable<Json>,"provider_message_id"?: string | null,"read_at"?: string | null,"related_id"?: string | null,"replied_at"?: string | null,"send_after"?: string,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["notification_status"],"template": string,"to": string
                  }
                  Update: {
                    "attempts"?: number,"channel"?: Database["public"]['Enums']["notification_channel"],"created_at"?: string,"dedupe_key"?: string | null,"delivered_at"?: string | null,"id"?: string,"last_error"?: string | null,"org_id"?: string,"payload"?: NonNullable<Json>,"provider_message_id"?: string | null,"read_at"?: string | null,"related_id"?: string | null,"replied_at"?: string | null,"send_after"?: string,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["notification_status"],"template"?: string,"to"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"org_members": {
                  Row: {
                    "created_at": string,"display_name": string | null,"org_id": string,"phone_whatsapp": string | null,"pin_set_at": string | null,"role": Database["public"]['Enums']["member_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"org_id": string,"phone_whatsapp"?: string | null,"pin_set_at"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"org_id"?: string,"phone_whatsapp"?: string | null,"pin_set_at"?: string | null,"role"?: Database["public"]['Enums']["member_role"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "org_members_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"orgs": {
                  Row: {
                    "agents_enabled": (string)[],"billing_cadence": Database["public"]['Enums']["billing_cadence"],"country": string,"created_at": string,"currency": string,"default_policy_id": string | null,"fuel_unit": string,"id": string,"locale": string,"name": string,"payment_plan_max_days": number,"payment_plan_max_installments": number,"payment_terms_days": number,"photo_check": boolean,"plan_id": string,"suspended_at": string | null,"timezone": string,"whatsapp_enabled": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "agents_enabled"?: (string)[],"billing_cadence"?: Database["public"]['Enums']["billing_cadence"],"country"?: string,"created_at"?: string,"currency"?: string,"default_policy_id"?: string | null,"fuel_unit"?: string,"id"?: string,"locale"?: string,"name": string,"payment_plan_max_days"?: number,"payment_plan_max_installments"?: number,"payment_terms_days"?: number,"photo_check"?: boolean,"plan_id"?: string,"suspended_at"?: string | null,"timezone"?: string,"whatsapp_enabled"?: boolean
                  }
                  Update: {
                    "agents_enabled"?: (string)[],"billing_cadence"?: Database["public"]['Enums']["billing_cadence"],"country"?: string,"created_at"?: string,"currency"?: string,"default_policy_id"?: string | null,"fuel_unit"?: string,"id"?: string,"locale"?: string,"name"?: string,"payment_plan_max_days"?: number,"payment_plan_max_installments"?: number,"payment_terms_days"?: number,"photo_check"?: boolean,"plan_id"?: string,"suspended_at"?: string | null,"timezone"?: string,"whatsapp_enabled"?: boolean
                  }
                  Relationships: [
                    {
      foreignKeyName: "orgs_id_default_policy_id_fkey"
      columns: ["id","default_policy_id"]
isOneToOne: false
      referencedRelation: "billing_policies"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "orgs_plan_id_fkey"
      columns: ["plan_id"]
isOneToOne: false
      referencedRelation: "plans"
      referencedColumns: ["id"]
    }
                  ]
                },"part_cross_refs": {
                  Row: {
                    "brand": string,"created_at": string,"id": string,"number": string,"org_id": string,"part_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "brand": string,"created_at"?: string,"id"?: string,"number": string,"org_id": string,"part_id": string
                  }
                  Update: {
                    "brand"?: string,"created_at"?: string,"id"?: string,"number"?: string,"org_id"?: string,"part_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "part_cross_refs_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "part_cross_refs_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "part_stock"
      referencedColumns: ["org_id","part_id"]
    },{
      foreignKeyName: "part_cross_refs_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "parts"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"part_order_lines": {
                  Row: {
                    "id": string,"order_id": string,"org_id": string,"part_id": string,"quantity": number,"unit_cost_cents": number
                  }
                  ComputedFields: never
                  Insert: {
                    "id"?: string,"order_id": string,"org_id": string,"part_id": string,"quantity": number,"unit_cost_cents": number
                  }
                  Update: {
                    "id"?: string,"order_id"?: string,"org_id"?: string,"part_id"?: string,"quantity"?: number,"unit_cost_cents"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "part_order_lines_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "part_order_lines_org_id_order_id_fkey"
      columns: ["org_id","order_id"]
isOneToOne: false
      referencedRelation: "part_orders"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "part_order_lines_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "part_stock"
      referencedColumns: ["org_id","part_id"]
    },{
      foreignKeyName: "part_order_lines_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "parts"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"part_orders": {
                  Row: {
                    "created_at": string,"created_by": string | null,"expected_on": string | null,"id": string,"machine_id": string | null,"notes": string | null,"ordered_at": string,"org_id": string,"received_at": string | null,"reference": string | null,"status": Database["public"]['Enums']["part_order_status"],"supplier": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"expected_on"?: string | null,"id"?: string,"machine_id"?: string | null,"notes"?: string | null,"ordered_at"?: string,"org_id": string,"received_at"?: string | null,"reference"?: string | null,"status"?: Database["public"]['Enums']["part_order_status"],"supplier"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"expected_on"?: string | null,"id"?: string,"machine_id"?: string | null,"notes"?: string | null,"ordered_at"?: string,"org_id"?: string,"received_at"?: string | null,"reference"?: string | null,"status"?: Database["public"]['Enums']["part_order_status"],"supplier"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "part_orders_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "part_orders_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"part_usages": {
                  Row: {
                    "created_at": string,"id": string,"machine_id": string,"maintenance_event_id": string | null,"notes": string | null,"org_id": string,"part_id": string,"quantity": number,"recorded_by": string | null,"unit_cost_cents": number,"used_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"machine_id": string,"maintenance_event_id"?: string | null,"notes"?: string | null,"org_id": string,"part_id": string,"quantity": number,"recorded_by"?: string | null,"unit_cost_cents": number,"used_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"machine_id"?: string,"maintenance_event_id"?: string | null,"notes"?: string | null,"org_id"?: string,"part_id"?: string,"quantity"?: number,"recorded_by"?: string | null,"unit_cost_cents"?: number,"used_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "part_usages_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "part_usages_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "part_usages_org_id_maintenance_event_id_fkey"
      columns: ["org_id","maintenance_event_id"]
isOneToOne: false
      referencedRelation: "maintenance_events"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "part_usages_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "part_stock"
      referencedColumns: ["org_id","part_id"]
    },{
      foreignKeyName: "part_usages_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "parts"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"parts": {
                  Row: {
                    "active": boolean,"created_at": string,"id": string,"min_stock": number,"name": string,"notes": string | null,"org_id": string,"part_number": string | null,"unit": string,"part_stock": {
              "avg_cost_cents": number | null,
"on_hand": number | null,
"on_order": number | null,
"org_id": string,
"part_id": string
            } | null
                  }
                  ComputedFields: "part_stock"
                  Insert: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"min_stock"?: number,"name": string,"notes"?: string | null,"org_id": string,"part_number"?: string | null,"unit"?: string
                  }
                  Update: {
                    "active"?: boolean,"created_at"?: string,"id"?: string,"min_stock"?: number,"name"?: string,"notes"?: string | null,"org_id"?: string,"part_number"?: string | null,"unit"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "parts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"payments": {
                  Row: {
                    "amount_cents": number,"billing_run_id": string | null,"contract_id": string,"created_at": string,"id": string,"method": Database["public"]['Enums']["payment_method"],"org_id": string,"paid_at": string,"recorded_by": string | null,"reference": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_cents": number,"billing_run_id"?: string | null,"contract_id": string,"created_at"?: string,"id"?: string,"method": Database["public"]['Enums']["payment_method"],"org_id": string,"paid_at": string,"recorded_by"?: string | null,"reference"?: string | null
                  }
                  Update: {
                    "amount_cents"?: number,"billing_run_id"?: string | null,"contract_id"?: string,"created_at"?: string,"id"?: string,"method"?: Database["public"]['Enums']["payment_method"],"org_id"?: string,"paid_at"?: string,"recorded_by"?: string | null,"reference"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_org_id_billing_run_id_fkey"
      columns: ["org_id","billing_run_id"]
isOneToOne: false
      referencedRelation: "billing_run_balances"
      referencedColumns: ["org_id","billing_run_id"]
    },{
      foreignKeyName: "payments_org_id_billing_run_id_fkey"
      columns: ["org_id","billing_run_id"]
isOneToOne: false
      referencedRelation: "billing_runs"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "payments_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "payments_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "payments_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    }
                  ]
                },"plans": {
                  Row: {
                    "agents": (string)[],"id": string,"max_machines": number | null,"max_users": number | null,"monthly_ai_tokens": number,"name": string,"price_cents": number
                  }
                  ComputedFields: never
                  Insert: {
                    "agents"?: (string)[],"id": string,"max_machines"?: number | null,"max_users"?: number | null,"monthly_ai_tokens"?: number,"name": string,"price_cents": number
                  }
                  Update: {
                    "agents"?: (string)[],"id"?: string,"max_machines"?: number | null,"max_users"?: number | null,"monthly_ai_tokens"?: number,"name"?: string,"price_cents"?: number
                  }
                  Relationships: [
                    
                  ]
                },"schedule_parts": {
                  Row: {
                    "created_at": string,"id": string,"org_id": string,"part_id": string,"quantity": number,"schedule_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"org_id": string,"part_id": string,"quantity": number,"schedule_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"org_id"?: string,"part_id"?: string,"quantity"?: number,"schedule_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "schedule_parts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "schedule_parts_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "part_stock"
      referencedColumns: ["org_id","part_id"]
    },{
      foreignKeyName: "schedule_parts_org_id_part_id_fkey"
      columns: ["org_id","part_id"]
isOneToOne: false
      referencedRelation: "parts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "schedule_parts_org_id_schedule_id_fkey"
      columns: ["org_id","schedule_id"]
isOneToOne: false
      referencedRelation: "maintenance_schedules"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"usage_readings": {
                  Row: {
                    "contract_id": string | null,"created_at": string,"flags": (string)[],"hour_meter": number,"id": string,"kind": Database["public"]['Enums']["reading_kind"],"machine_id": string,"notes": string | null,"org_id": string,"photo_check": Json | null,"photo_path": string | null,"read_at": string,"received_at": string,"recorded_by": string | null,"reviewed_at": string | null,"source": Database["public"]['Enums']["downtime_source"]
                  }
                  ComputedFields: never
                  Insert: {
                    "contract_id"?: string | null,"created_at"?: string,"flags"?: (string)[],"hour_meter": number,"id"?: string,"kind"?: Database["public"]['Enums']["reading_kind"],"machine_id": string,"notes"?: string | null,"org_id": string,"photo_check"?: Json | null,"photo_path"?: string | null,"read_at": string,"received_at"?: string,"recorded_by"?: string | null,"reviewed_at"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"]
                  }
                  Update: {
                    "contract_id"?: string | null,"created_at"?: string,"flags"?: (string)[],"hour_meter"?: number,"id"?: string,"kind"?: Database["public"]['Enums']["reading_kind"],"machine_id"?: string,"notes"?: string | null,"org_id"?: string,"photo_check"?: Json | null,"photo_path"?: string | null,"read_at"?: string,"received_at"?: string,"recorded_by"?: string | null,"reviewed_at"?: string | null,"source"?: Database["public"]['Enums']["downtime_source"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "usage_readings_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "usage_readings_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "usage_readings_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "usage_readings_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                }
          }
          Views: {
            "agent_usage_monthly": {
                  Row: {
                    "agent": string,"calls": number | null,"cost_microusd": number | null,"counted_tokens": number | null,"input_tokens": number | null,"month": string | null,"org_id": string,"output_tokens": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "agent_usage_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"billing_run_balances": {
                  Row: {
                    "billing_run_id": string,"contract_id": string,"due_on": string | null,"org_id": string,"outstanding_cents": number | null,"paid_cents": number | null,"total_cents": number
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contract_balances"
      referencedColumns: ["org_id","contract_id"]
    },{
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "contracts"
      referencedColumns: ["org_id","id"]
    },{
      foreignKeyName: "billing_runs_org_id_contract_id_fkey"
      columns: ["org_id","contract_id"]
isOneToOne: false
      referencedRelation: "machine_locations"
      referencedColumns: ["org_id","contract_id"]
    }
                  ]
                },"contract_balances": {
                  Row: {
                    "balance_cents": number | null,"billed_cents": number | null,"contract_id": string,"org_id": string,"paid_cents": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "contracts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"fund_balances": {
                  Row: {
                    "balance_cents": number | null,"holder_name": string | null,"holder_user_id": string | null,"last_received_at": string | null,"last_spent_at": string | null,"org_id": string | null,"received_cents": number | null,"spent_cents": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                },"latest_readings": {
                  Row: {
                    "flags": (string)[],"hour_meter": number,"id": string,"kind": Database["public"]['Enums']["reading_kind"],"machine_id": string,"org_id": string,"photo_path": string | null,"read_at": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "usage_readings_org_id_machine_id_fkey"
      columns: ["org_id","machine_id"]
isOneToOne: false
      referencedRelation: "machines"
      referencedColumns: ["org_id","id"]
    }
                  ]
                },"machine_locations": {
                  Row: {
                    "contract_id": string,"customer_id": string,"customer_name": string,"machine_id": string,"on_rent_at": string,"org_id": string,"reference": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "contracts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                },"part_stock": {
                  Row: {
                    "avg_cost_cents": number | null,"on_hand": number | null,"on_order": number | null,"org_id": string,"part_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "parts_org_id_fkey"
      columns: ["org_id"]
isOneToOne: false
      referencedRelation: "orgs"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "add_contract_machine":
{ Args: { "p_contract": string,"p_machine": string,"p_on_rent": string,"p_rate_overrides"?: Json,"p_replaces"?: string }; Returns: string
                           },
"admin_add_member":
{ Args: { "p_actor": string,"p_display_name": string,"p_org": string,"p_role": Database["public"]['Enums']["member_role"],"p_user": string }; Returns: undefined
                           },
"admin_create_org":
{ Args: { "p_actor": string,"p_contact_phone"?: string,"p_fuel_unit": string,"p_name": string,"p_notes"?: string,"p_owner": string,"p_owner_name": string,"p_plan": string,"p_policies"?: Json,"p_timezone": string }; Returns: string
                           },
"admin_org_backoffice":
{ Args: { "p_org": string }; Returns: {
              "contact_phone": string,"created_by": string,"labels_delivered_at": string,"notes": string,"setup_fee_paid_at": string
            }[]
                           },
"admin_org_members":
{ Args: { "p_org": string }; Returns: {
              "added_at": string,"display_name": string,"email": string,"last_sign_in_at": string,"role": Database["public"]['Enums']["member_role"],"user_id": string
            }[]
                           },
"admin_org_stats":
{ Args: Record<PropertyKey, never>; Returns: {
              "active_machines": number,"contracts": number,"field_reports": number,"last_activity_at": string,"members": number,"org_id": string,"owners_signed_in": number
            }[]
                           },
"admin_remove_member":
{ Args: { "p_actor": string,"p_org": string,"p_user": string }; Returns: undefined
                           },
"admin_save_notes":
{ Args: { "p_actor": string,"p_contact_phone": string,"p_notes": string,"p_org": string }; Returns: undefined
                           },
"admin_set_milestone":
{ Args: { "p_actor": string,"p_done": boolean,"p_org": string,"p_step": string }; Returns: undefined
                           },
"admin_set_org_suspended":
{ Args: { "p_actor": string,"p_org": string,"p_suspended": boolean }; Returns: undefined
                           },
"admin_update_org":
{ Args: { "p_actor": string,"p_fuel_unit": string,"p_name": string,"p_org": string,"p_plan": string,"p_timezone": string }; Returns: undefined
                           },
"agent_budget":
{ Args: { "p_agent": string,"p_org": string }; Returns: Json
                           },
"apply_agent_draft":
{ Args: { "p_draft": string,"p_patch"?: Json }; Returns: string
                           },
"auth_user_id_by_email":
{ Args: { "p_email": string }; Returns: string
                           },
"auto_confirm_downtime":
{ Args: { "p_notification": string }; Returns: boolean
                           },
"claim_agent_jobs":
{ Args: { "p_ids"?: (string)[],"p_limit": number }; Returns: {
              "agent": string,
"attempts": number,
"created_at": string,
"dedupe_key": string | null,
"finished_at": string | null,
"id": string,
"input": NonNullable<Json>,
"last_error": string | null,
"org_id": string,
"run_after": string,
"session_id": string | null,
"status": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "agent_jobs"
        isOneToOne: false
        isSetofReturn: true
      } },
"claim_notifications":
{ Args: { "p_limit": number }; Returns: {
              "attempts": number,
"channel": Database["public"]['Enums']["notification_channel"],
"created_at": string,
"dedupe_key": string | null,
"delivered_at": string | null,
"id": string,
"last_error": string | null,
"org_id": string,
"payload": NonNullable<Json>,
"provider_message_id": string | null,
"read_at": string | null,
"related_id": string | null,
"replied_at": string | null,
"send_after": string,
"sent_at": string | null,
"status": Database["public"]['Enums']["notification_status"],
"template": string,
"to": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "notifications"
        isOneToOne: false
        isSetofReturn: true
      } },
"close_contract":
{ Args: { "p_contract": string,"p_end_at": string }; Returns: undefined
                           },
"create_contract":
{ Args: { "p": Json,"p_org": string }; Returns: string
                           },
"create_org":
{ Args: { "p_display_name"?: string,"p_name": string,"p_policies"?: Json }; Returns: string
                           },
"import_schedule":
{ Args: { "p": Json,"p_org": string }; Returns: Json
                           },
"issue_billing_run":
{ Args: { "p_due_on": string,"p_run": string }; Returns: number
                           },
"meter_points":
{ Args: { "p_machine"?: string,"p_org": string,"p_since": string }; Returns: {
              "hour_meter": number,"kind": Database["public"]['Enums']["reading_kind"],"machine_id": string,"read_at": string
            }[]
                           },
"part_stock":
{ Args: { "": Database["public"]['Tables']["parts"]['Row'] }; Returns: { error: true } & "the function public.part_stock with parameter or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache"
                          SetofOptions: {
        from: "parts"
        to: "part_stock"
        isOneToOne: true
        isSetofReturn: true
      } },
"qr_attach_photo":
{ Args: { "p_path": string,"p_report": string }; Returns: undefined
                           },
"qr_machine":
{ Args: { "p_token": string }; Returns: Json
                           },
"qr_photo_check":
{ Args: { "p_check": Json,"p_report": string }; Returns: undefined
                           },
"qr_report":
{ Args: { "p": Json,"p_ip": string,"p_pin": string,"p_token": string }; Returns: Json
                           },
"receive_part_order":
{ Args: { "p_order": string,"p_received_at"?: string }; Returns: undefined
                           },
"record_service":
{ Args: { "p_close_downtime"?: boolean,"p_condition"?: Database["public"]['Enums']["machine_condition"],"p_cost_cents"?: number,"p_down_from"?: string,"p_down_to"?: string,"p_downtime"?: string,"p_hour_meter": number,"p_inspection"?: Json,"p_kind"?: Database["public"]['Enums']["maintenance_kind"],"p_machine": string,"p_notes"?: string,"p_org": string,"p_parts"?: Json,"p_performed_at": string,"p_schedule": string }; Returns: string
                           },
"regenerate_qr_token":
{ Args: { "p_machine": string }; Returns: string
                           },
"resolve_agent_draft":
{ Args: { "p_draft": string,"p_result"?: string,"p_status": string }; Returns: undefined
                           },
"save_policy":
{ Args: { "p_config": Json,"p_name": string,"p_org": string,"p_policy": string }; Returns: string
                           },
"set_member_phone":
{ Args: { "p_org": string,"p_phone": string,"p_user": string }; Returns: undefined
                           },
"set_member_pin":
{ Args: { "p_org": string,"p_pin": string,"p_user": string }; Returns: undefined
                           },
"sign_contract":
{ Args: { "p_contract": string }; Returns: undefined
                           },
"whatsapp_reply":
{ Args: { "p_from": string,"p_message_id": string,"p_payload": string,"p_text": string }; Returns: Json
                           },
"whatsapp_route":
{ Args: { "p_from": string }; Returns: Json
                           },
"whatsapp_status":
{ Args: { "p_at": string,"p_error"?: string,"p_message_id": string,"p_status": string }; Returns: undefined
                           }
          }
          Enums: {
            "billing_cadence": "monthly"|"semimonthly"|"weekly"|"contract_end","billing_run_status": "draft"|"issued"|"void","confirmation_status": "pending"|"confirmed"|"disputed","contract_status": "draft"|"active"|"closed"|"cancelled","downtime_source": "qr"|"dashboard"|"whatsapp"|"import","expense_payment": "fund"|"direct","extra_kind": "delivery"|"pickup"|"operator"|"fuel"|"other","extra_unit": "flat"|"per_day"|"per_unit","inspection_rating": "good"|"attention"|"failed"|"na","machine_condition": "operational"|"restricted"|"down","machine_status": "available"|"rented"|"down"|"retired","maintenance_kind": "service"|"repair","member_role": "owner"|"staff"|"mechanic"|"operator","money_source": "company_account"|"cash"|"personal"|"other","notification_channel": "whatsapp"|"email","notification_status": "queued"|"sending"|"sent"|"failed"|"cancelled","part_order_status": "ordered"|"received"|"cancelled","payment_method": "cash"|"transfer"|"check"|"card"|"other","reading_kind": "shift_start"|"shift_end"|"manual"|"meter_reset"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "billing_cadence": ["monthly", "semimonthly", "weekly", "contract_end"],"billing_run_status": ["draft", "issued", "void"],"confirmation_status": ["pending", "confirmed", "disputed"],"contract_status": ["draft", "active", "closed", "cancelled"],"downtime_source": ["qr", "dashboard", "whatsapp", "import"],"expense_payment": ["fund", "direct"],"extra_kind": ["delivery", "pickup", "operator", "fuel", "other"],"extra_unit": ["flat", "per_day", "per_unit"],"inspection_rating": ["good", "attention", "failed", "na"],"machine_condition": ["operational", "restricted", "down"],"machine_status": ["available", "rented", "down", "retired"],"maintenance_kind": ["service", "repair"],"member_role": ["owner", "staff", "mechanic", "operator"],"money_source": ["company_account", "cash", "personal", "other"],"notification_channel": ["whatsapp", "email"],"notification_status": ["queued", "sending", "sent", "failed", "cancelled"],"part_order_status": ["ordered", "received", "cancelled"],"payment_method": ["cash", "transfer", "check", "card", "other"],"reading_kind": ["shift_start", "shift_end", "manual", "meter_reset"]
          }
        }
} as const

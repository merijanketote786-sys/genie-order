export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      acc_accounts: {
        Row: {
          code: string
          created_at: string
          id: string
          is_active: boolean
          is_payment: boolean
          is_system: boolean
          name: string
          opening_balance: number
          parent_id: string | null
          system_key: string | null
          type: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_payment?: boolean
          is_system?: boolean
          name: string
          opening_balance?: number
          parent_id?: string | null
          system_key?: string | null
          type: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_payment?: boolean
          is_system?: boolean
          name?: string
          opening_balance?: number
          parent_id?: string | null
          system_key?: string | null
          type?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "acc_accounts_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "acc_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      acc_journal_lines: {
        Row: {
          account_id: string
          credit: number
          debit: number
          id: string
          journal_id: string
          line_no: number
          memo: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          credit?: number
          debit?: number
          id?: string
          journal_id: string
          line_no?: number
          memo?: string | null
          workspace_id: string
        }
        Update: {
          account_id?: string
          credit?: number
          debit?: number
          id?: string
          journal_id?: string
          line_no?: number
          memo?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "acc_journal_lines_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "acc_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acc_journal_lines_journal_id_fkey"
            columns: ["journal_id"]
            isOneToOne: false
            referencedRelation: "acc_journals"
            referencedColumns: ["id"]
          },
        ]
      }
      acc_journals: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          entry_date: string
          id: string
          posted_at: string | null
          posted_by: string | null
          reference: string | null
          reversal_of: string | null
          reversed_by: string | null
          source_id: string | null
          source_type: string
          status: string
          total: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          entry_date: string
          id?: string
          posted_at?: string | null
          posted_by?: string | null
          reference?: string | null
          reversal_of?: string | null
          reversed_by?: string | null
          source_id?: string | null
          source_type?: string
          status?: string
          total?: number
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          entry_date?: string
          id?: string
          posted_at?: string | null
          posted_by?: string | null
          reference?: string | null
          reversal_of?: string | null
          reversed_by?: string | null
          source_id?: string | null
          source_type?: string
          status?: string
          total?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "acc_journals_reversal_of_fkey"
            columns: ["reversal_of"]
            isOneToOne: false
            referencedRelation: "acc_journals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acc_journals_reversed_by_fkey"
            columns: ["reversed_by"]
            isOneToOne: false
            referencedRelation: "acc_journals"
            referencedColumns: ["id"]
          },
        ]
      }
      acc_settings: {
        Row: {
          credit_days: number
          fy_end: string | null
          fy_start: string | null
          lock_date: string | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          credit_days?: number
          fy_end?: string | null
          fy_start?: string | null
          lock_date?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          credit_days?: number
          fy_end?: string | null
          fy_start?: string | null
          lock_date?: string | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      att_days: {
        Row: {
          day: string
          id: string
          in_time: string | null
          labour_id: string
          ot_hours: number
          out_time: string | null
          source: string
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          day: string
          id?: string
          in_time?: string | null
          labour_id: string
          ot_hours?: number
          out_time?: string | null
          source?: string
          status: string
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          day?: string
          id?: string
          in_time?: string | null
          labour_id?: string
          ot_hours?: number
          out_time?: string | null
          source?: string
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "att_days_labour_id_fkey"
            columns: ["labour_id"]
            isOneToOne: false
            referencedRelation: "att_labour"
            referencedColumns: ["id"]
          },
        ]
      }
      att_devices: {
        Row: {
          created_at: string
          id: string
          kind: string
          last_seen: string | null
          name: string
          serial: string | null
          token: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind?: string
          last_seen?: string | null
          name: string
          serial?: string | null
          token?: string
          workspace_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          last_seen?: string | null
          name?: string
          serial?: string | null
          token?: string
          workspace_id?: string
        }
        Relationships: []
      }
      att_labour: {
        Row: {
          bio_id: string | null
          created_at: string
          full_hours: number
          half_hours: number
          id: string
          is_active: boolean
          name: string
          ot_rate: number
          paid_leaves: number
          phone: string | null
          post_expense: boolean
          rate: number
          salary_type: string
          work_days: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          bio_id?: string | null
          created_at?: string
          full_hours?: number
          half_hours?: number
          id?: string
          is_active?: boolean
          name: string
          ot_rate?: number
          paid_leaves?: number
          phone?: string | null
          post_expense?: boolean
          rate?: number
          salary_type?: string
          work_days?: number
          workspace_id?: string
        }
        Update: {
          bio_id?: string | null
          created_at?: string
          full_hours?: number
          half_hours?: number
          id?: string
          is_active?: boolean
          name?: string
          ot_rate?: number
          paid_leaves?: number
          phone?: string | null
          post_expense?: boolean
          rate?: number
          salary_type?: string
          work_days?: number
          workspace_id?: string
        }
        Relationships: []
      }
      att_payments: {
        Row: {
          amount: number
          client_ref: string | null
          created_at: string
          created_by: string | null
          expense_posted: boolean
          id: string
          kind: string
          labour_id: string
          method: string
          note: string | null
          pay_date: string
          period_from: string | null
          period_to: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          expense_posted?: boolean
          id?: string
          kind: string
          labour_id: string
          method?: string
          note?: string | null
          pay_date?: string
          period_from?: string | null
          period_to?: string | null
          workspace_id?: string
        }
        Update: {
          amount?: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          expense_posted?: boolean
          id?: string
          kind?: string
          labour_id?: string
          method?: string
          note?: string | null
          pay_date?: string
          period_from?: string | null
          period_to?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "att_payments_labour_id_fkey"
            columns: ["labour_id"]
            isOneToOne: false
            referencedRelation: "att_labour"
            referencedColumns: ["id"]
          },
        ]
      }
      att_punches: {
        Row: {
          bio_id: string
          created_at: string
          day: string
          device_id: string | null
          id: string
          source: string
          tm: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          bio_id: string
          created_at?: string
          day: string
          device_id?: string | null
          id?: string
          source?: string
          tm: string
          workspace_id?: string
        }
        Update: {
          bio_id?: string
          created_at?: string
          day?: string
          device_id?: string | null
          id?: string
          source?: string
          tm?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "att_punches_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "att_devices"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          created_at: string
          created_by: string | null
          details: Json | null
          entity: string
          entity_id: string | null
          id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          created_by?: string | null
          details?: Json | null
          entity: string
          entity_id?: string | null
          id?: string
          workspace_id?: string
        }
        Update: {
          action?: string
          created_at?: string
          created_by?: string | null
          details?: Json | null
          entity?: string
          entity_id?: string | null
          id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      courier_profiles: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          id: string
          name: string
          source_file: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          config: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          source_file?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          source_file?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          address: string | null
          city: string | null
          courier_service_name: string | null
          created_at: string
          created_by: string | null
          credit_limit: number | null
          email: string | null
          goods_adda_name: string | null
          id: string
          name: string | null
          opening_balance: number
          phone: string
          pos_scoped: boolean
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          city?: string | null
          courier_service_name?: string | null
          created_at?: string
          created_by?: string | null
          credit_limit?: number | null
          email?: string | null
          goods_adda_name?: string | null
          id?: string
          name?: string | null
          opening_balance?: number
          phone: string
          pos_scoped?: boolean
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          address?: string | null
          city?: string | null
          courier_service_name?: string | null
          created_at?: string
          created_by?: string | null
          credit_limit?: number | null
          email?: string | null
          goods_adda_name?: string | null
          id?: string
          name?: string | null
          opening_balance?: number
          phone?: string
          pos_scoped?: boolean
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number
          attachment: string | null
          category: string
          client_ref: string | null
          created_at: string
          created_by: string | null
          description: string | null
          expense_date: string
          id: string
          method: string
          status: string
          store_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          attachment?: string | null
          category: string
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_date?: string
          id?: string
          method?: string
          status?: string
          store_id?: string | null
          workspace_id?: string
        }
        Update: {
          amount?: number
          attachment?: string | null
          category?: string
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          expense_date?: string
          id?: string
          method?: string
          status?: string
          store_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expenses_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          cod_amount: number | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          customer_name: string | null
          id: string
          invoice_number: string
          invoice_text: string
          paid_at: string | null
          payment_method: string | null
          payment_status: string
          phone: string | null
          total: number | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          cod_amount?: number | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          id?: string
          invoice_number: string
          invoice_text: string
          paid_at?: string | null
          payment_method?: string | null
          payment_status?: string
          phone?: string | null
          total?: number | null
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          cod_amount?: number | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          id?: string
          invoice_number?: string
          invoice_text?: string
          paid_at?: string | null
          payment_method?: string | null
          payment_status?: string
          phone?: string | null
          total?: number | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      label_settings: {
        Row: {
          config: NonNullable<Json>
          scope: string
          updated_at: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          scope?: string
          updated_at?: string
          user_id: string
          workspace_id: string
        }
        Update: {
          config?: NonNullable<Json>
          scope?: string
          updated_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      order_templates: {
        Row: {
          created_at: string
          id: string
          is_selected: boolean
          kind: string
          name: string
          template_text: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_selected?: boolean
          kind?: string
          name?: string
          template_text: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_selected?: boolean
          kind?: string
          name?: string
          template_text?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      orders: {
        Row: {
          address: string | null
          advance: string | null
          city: string | null
          cod_amount: number | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          customer_name: string | null
          delivery: string | null
          id: string
          order_number: string | null
          order_text: string
          payment_method: string | null
          phone: string | null
          product: string | null
          product_total: number | null
          qty: string | null
          status: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          advance?: string | null
          city?: string | null
          cod_amount?: number | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          delivery?: string | null
          id?: string
          order_number?: string | null
          order_text: string
          payment_method?: string | null
          phone?: string | null
          product?: string | null
          product_total?: number | null
          qty?: string | null
          status?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          address?: string | null
          advance?: string | null
          city?: string | null
          cod_amount?: number | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          delivery?: string | null
          id?: string
          order_number?: string | null
          order_text?: string
          payment_method?: string | null
          phone?: string | null
          product?: string | null
          product_total?: number | null
          qty?: string | null
          status?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_backup_runs: {
        Row: {
          created_at: string
          error: string | null
          file_name: string | null
          id: string
          status: string
          target: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          file_name?: string | null
          id?: string
          status: string
          target: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          error?: string | null
          file_name?: string | null
          id?: string
          status?: string
          target?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_cash_counts: {
        Row: {
          count_date: string
          counted: number
          created_at: string
          created_by: string | null
          expected: number
          id: string
          note: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          count_date: string
          counted: number
          created_at?: string
          created_by?: string | null
          expected: number
          id?: string
          note?: string | null
          workspace_id?: string
        }
        Update: {
          count_date?: string
          counted?: number
          created_at?: string
          created_by?: string | null
          expected?: number
          id?: string
          note?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      pos_cash_entries: {
        Row: {
          account_id: string | null
          amount: number
          category: string
          client_ref: string | null
          created_at: string
          created_by: string | null
          direction: string
          entry_date: string
          id: string
          journal_id: string | null
          method: string
          note: string | null
          party: string | null
          status: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount: number
          category?: string
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          direction: string
          entry_date: string
          id?: string
          journal_id?: string | null
          method?: string
          note?: string | null
          party?: string | null
          status?: string
          workspace_id?: string
        }
        Update: {
          account_id?: string | null
          amount?: number
          category?: string
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          direction?: string
          entry_date?: string
          id?: string
          journal_id?: string | null
          method?: string
          note?: string | null
          party?: string | null
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_cash_entries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "acc_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          workspace_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_commission_payouts: {
        Row: {
          amount: number
          client_ref: string
          created_at: string
          created_by: string | null
          expense_id: string | null
          id: string
          method: string
          note: string | null
          pay_date: string
          period_from: string
          period_to: string
          salesman_id: string
          salesman_name: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          client_ref: string
          created_at?: string
          created_by?: string | null
          expense_id?: string | null
          id?: string
          method?: string
          note?: string | null
          pay_date?: string
          period_from: string
          period_to: string
          salesman_id: string
          salesman_name?: string | null
          workspace_id: string
        }
        Update: {
          amount?: number
          client_ref?: string
          created_at?: string
          created_by?: string | null
          expense_id?: string | null
          id?: string
          method?: string
          note?: string | null
          pay_date?: string
          period_from?: string
          period_to?: string
          salesman_id?: string
          salesman_name?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_commission_payouts_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_confirmflow_pushes: {
        Row: {
          account_id: string | null
          attempts: number
          confirmflow_order_id: number | null
          confirmflow_status: string | null
          created_at: string
          created_by: string | null
          external_id: string
          http_status: number | null
          id: string
          message: string | null
          order_number: string | null
          payload: NonNullable<Json>
          sale_id: string | null
          shipment_id: string | null
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          attempts?: number
          confirmflow_order_id?: number | null
          confirmflow_status?: string | null
          created_at?: string
          created_by?: string | null
          external_id: string
          http_status?: number | null
          id?: string
          message?: string | null
          order_number?: string | null
          payload?: NonNullable<Json>
          sale_id?: string | null
          shipment_id?: string | null
          status?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          account_id?: string | null
          attempts?: number
          confirmflow_order_id?: number | null
          confirmflow_status?: string | null
          created_at?: string
          created_by?: string | null
          external_id?: string
          http_status?: number | null
          id?: string
          message?: string | null
          order_number?: string | null
          payload?: NonNullable<Json>
          sale_id?: string | null
          shipment_id?: string | null
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_confirmflow_pushes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "pos_courier_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_confirmflow_pushes_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "pos_shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_courier_accounts: {
        Row: {
          config: NonNullable<Json>
          courier: string
          created_at: string
          credentials: NonNullable<Json>
          credentials_status: string
          id: string
          is_active: boolean
          is_default: boolean
          label: string
          last_test_at: string | null
          last_test_result: string | null
          last_validated_at: string | null
          settings: NonNullable<Json>
          updated_at: string
          webhook_token: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          courier: string
          created_at?: string
          credentials?: NonNullable<Json>
          credentials_status?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label?: string
          last_test_at?: string | null
          last_test_result?: string | null
          last_validated_at?: string | null
          settings?: NonNullable<Json>
          updated_at?: string
          webhook_token?: string | null
          workspace_id?: string
        }
        Update: {
          config?: NonNullable<Json>
          courier?: string
          created_at?: string
          credentials?: NonNullable<Json>
          credentials_status?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          label?: string
          last_test_at?: string | null
          last_test_result?: string | null
          last_validated_at?: string | null
          settings?: NonNullable<Json>
          updated_at?: string
          webhook_token?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      pos_courier_events: {
        Row: {
          dedupe_key: string | null
          id: string
          payload: NonNullable<Json>
          received_at: string
          result: string | null
          shipment_id: string | null
          source: string
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          dedupe_key?: string | null
          id?: string
          payload: NonNullable<Json>
          received_at?: string
          result?: string | null
          shipment_id?: string | null
          source: string
          workspace_id?: string | null
        }
        Update: {
          dedupe_key?: string | null
          id?: string
          payload?: NonNullable<Json>
          received_at?: string
          result?: string | null
          shipment_id?: string | null
          source?: string
          workspace_id?: string | null
        }
        Relationships: []
      }
      pos_courier_secrets: {
        Row: {
          account_id: string
          ciphertext: string
          field_names: string[]
          key_id: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          ciphertext: string
          field_names?: string[]
          key_id: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          account_id?: string
          ciphertext?: string
          field_names?: string[]
          key_id?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_courier_secrets_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "pos_courier_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_doc_counters: {
        Row: {
          kind: string
          next_no: number
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          kind: string
          next_no: number
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          kind?: string
          next_no?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      pos_firms: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_id: string
          pin_hash: string | null
          root_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          name: string
          owner_id: string
          pin_hash?: string | null
          root_id: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
          pin_hash?: string | null
          root_id?: string
        }
        Relationships: []
      }
      pos_fixed_assets: {
        Row: {
          category: string
          created_at: string
          created_by: string | null
          id: string
          location: string
          name: string
          notes: string
          purchase_cost: number
          purchase_date: string | null
          quantity: number
          serial_number: string
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          created_by?: string | null
          id?: string
          location?: string
          name: string
          notes?: string
          purchase_cost?: number
          purchase_date?: string | null
          quantity?: number
          serial_number?: string
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string | null
          id?: string
          location?: string
          name?: string
          notes?: string
          purchase_cost?: number
          purchase_date?: string | null
          quantity?: number
          serial_number?: string
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_member_roles: {
        Row: {
          default_store_id: string | null
          perms: string[] | null
          role: string
          store_ids: string[] | null
          updated_at: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          default_store_id?: string | null
          perms?: string[] | null
          role: string
          store_ids?: string[] | null
          updated_at?: string
          user_id: string
          workspace_id?: string
        }
        Update: {
          default_store_id?: string | null
          perms?: string[] | null
          role?: string
          store_ids?: string[] | null
          updated_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_member_roles_default_store_id_fkey"
            columns: ["default_store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_mfg_unlocks: {
        Row: {
          expires_at: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          user_id: string
          workspace_id: string
        }
        Update: {
          expires_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_payments: {
        Row: {
          amount: number
          client_ref: string | null
          created_at: string
          created_by: string | null
          customer_id: string | null
          direction: string
          id: string
          kind: string
          method: string
          note: string | null
          purchase_id: string | null
          sale_id: string | null
          status: string
          supplier_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          direction: string
          id?: string
          kind?: string
          method: string
          note?: string | null
          purchase_id?: string | null
          sale_id?: string | null
          status?: string
          supplier_id?: string | null
          workspace_id?: string
        }
        Update: {
          amount?: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          direction?: string
          id?: string
          kind?: string
          method?: string
          note?: string | null
          purchase_id?: string | null
          sale_id?: string | null
          status?: string
          supplier_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_payments_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_payments_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "pos_sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_payments_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_recipes: {
        Row: {
          expenses: NonNullable<Json>
          id: string
          materials: NonNullable<Json>
          output_qty: number
          outputs: NonNullable<Json>
          product_id: string
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          expenses?: NonNullable<Json>
          id?: string
          materials?: NonNullable<Json>
          output_qty?: number
          outputs?: NonNullable<Json>
          product_id: string
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          expenses?: NonNullable<Json>
          id?: string
          materials?: NonNullable<Json>
          output_qty?: number
          outputs?: NonNullable<Json>
          product_id?: string
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_recipes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_sale_commission: {
        Row: {
          custom: boolean
          pct: number
          sale_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          custom?: boolean
          pct: number
          sale_id: string
          workspace_id: string
        }
        Update: {
          custom?: boolean
          pct?: number
          sale_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_sale_commission_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: true
            referencedRelation: "pos_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_sale_items: {
        Row: {
          cost: number
          discount: number
          id: string
          line_total: number
          name: string
          note: string | null
          product_id: string | null
          qty: number
          rate: number
          rate_type: string | null
          sale_id: string
          sku: string | null
          stock_qty: number
          tax_amount: number
          tax_percent: number
          unit: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          cost?: number
          discount?: number
          id?: string
          line_total: number
          name: string
          note?: string | null
          product_id?: string | null
          qty: number
          rate: number
          rate_type?: string | null
          sale_id: string
          sku?: string | null
          stock_qty?: number
          tax_amount?: number
          tax_percent?: number
          unit?: string | null
          workspace_id: string
        }
        Update: {
          cost?: number
          discount?: number
          id?: string
          line_total?: number
          name?: string
          note?: string | null
          product_id?: string | null
          qty?: number
          rate?: number
          rate_type?: string | null
          sale_id?: string
          sku?: string | null
          stock_qty?: number
          tax_amount?: number
          tax_percent?: number
          unit?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_sale_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_sale_items_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "pos_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_sales: {
        Row: {
          balance: number
          client_ref: string | null
          commission_pct: number | null
          cost_total: number
          created_at: string
          created_by: string | null
          customer_id: string | null
          customer_name: string | null
          customer_phone: string | null
          delivery: number
          discount_total: number
          doc_number: string
          doc_type: string
          grand_total: number
          id: string
          invoice_id: string | null
          notes: string | null
          paid_total: number
          payload: Json | null
          payment_status: string
          ref_sale_id: string | null
          salesman_id: string | null
          salesman_name: string | null
          status: string
          subtotal: number
          tax_total: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          balance?: number
          client_ref?: string | null
          commission_pct?: number | null
          cost_total?: number
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          delivery?: number
          discount_total?: number
          doc_number: string
          doc_type?: string
          grand_total?: number
          id?: string
          invoice_id?: string | null
          notes?: string | null
          paid_total?: number
          payload?: Json | null
          payment_status?: string
          ref_sale_id?: string | null
          salesman_id?: string | null
          salesman_name?: string | null
          status?: string
          subtotal?: number
          tax_total?: number
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          balance?: number
          client_ref?: string | null
          commission_pct?: number | null
          cost_total?: number
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          delivery?: number
          discount_total?: number
          doc_number?: string
          doc_type?: string
          grand_total?: number
          id?: string
          invoice_id?: string | null
          notes?: string | null
          paid_total?: number
          payload?: Json | null
          payment_status?: string
          ref_sale_id?: string | null
          salesman_id?: string | null
          salesman_name?: string | null
          status?: string
          subtotal?: number
          tax_total?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_sales_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_sales_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_sales_ref_sale_id_fkey"
            columns: ["ref_sale_id"]
            isOneToOne: false
            referencedRelation: "pos_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_salesman_commission: {
        Row: {
          pct: number
          updated_at: string
          updated_by: string | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          pct?: number
          updated_at?: string
          updated_by?: string | null
          user_id: string
          workspace_id: string
        }
        Update: {
          pct?: number
          updated_at?: string
          updated_by?: string | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_settings: {
        Row: {
          config: NonNullable<Json>
          mfg_pin_hash: string | null
          pin_hash: string | null
          salesman_commission: boolean | null
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          mfg_pin_hash?: string | null
          pin_hash?: string | null
          salesman_commission?: boolean | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Update: {
          config?: NonNullable<Json>
          mfg_pin_hash?: string | null
          pin_hash?: string | null
          salesman_commission?: boolean | null
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      pos_shift_moves: {
        Row: {
          amount: number
          created_at: string
          created_by: string
          direction: string
          id: string
          note: string | null
          shift_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          created_by?: string
          direction: string
          id?: string
          note?: string | null
          shift_id: string
          workspace_id?: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string
          direction?: string
          id?: string
          note?: string | null
          shift_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_shift_moves_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "pos_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_shifts: {
        Row: {
          closed_at: string | null
          counted_cash: number | null
          expected_cash: number | null
          id: string
          note: string | null
          opened_at: string
          opening_float: number
          status: string
          summary: Json | null
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          counted_cash?: number | null
          expected_cash?: number | null
          id?: string
          note?: string | null
          opened_at?: string
          opening_float?: number
          status?: string
          summary?: Json | null
          user_id?: string
          workspace_id?: string
        }
        Update: {
          closed_at?: string | null
          counted_cash?: number | null
          expected_cash?: number | null
          id?: string
          note?: string | null
          opened_at?: string
          opening_float?: number
          status?: string
          summary?: Json | null
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_shipment_events: {
        Row: {
          actor: string | null
          actor_id: string | null
          created_at: string
          id: string
          kind: string
          note: string | null
          shipment_id: string
          status: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          actor_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          note?: string | null
          shipment_id: string
          status?: string | null
          workspace_id: string
        }
        Update: {
          actor?: string | null
          actor_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          note?: string | null
          shipment_id?: string
          status?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_shipment_events_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "pos_shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_shipment_job_items: {
        Row: {
          attempts: number
          id: string
          job_id: string
          last_error: string | null
          next_attempt_at: string | null
          result: Json | null
          shipment_id: string
          status: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          id?: string
          job_id: string
          last_error?: string | null
          next_attempt_at?: string | null
          result?: Json | null
          shipment_id: string
          status?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          attempts?: number
          id?: string
          job_id?: string
          last_error?: string | null
          next_attempt_at?: string | null
          result?: Json | null
          shipment_id?: string
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_shipment_job_items_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "pos_shipment_jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_shipment_job_items_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "pos_shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_shipment_jobs: {
        Row: {
          action: string
          created_at: string
          created_by: string | null
          failed: number
          finished_at: string | null
          id: string
          status: string
          succeeded: number
          total: number
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          created_by?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          status?: string
          succeeded?: number
          total?: number
          workspace_id: string
        }
        Update: {
          action?: string
          created_at?: string
          created_by?: string | null
          failed?: number
          finished_at?: string | null
          id?: string
          status?: string
          succeeded?: number
          total?: number
          workspace_id?: string
        }
        Relationships: []
      }
      pos_shipments: {
        Row: {
          account_id: string | null
          additional_parcel: boolean
          booked_at: string | null
          city: string
          city_code: string | null
          cod_amount: number
          confirm_token: string
          confirmation: string
          consignee_address: string
          consignee_name: string
          consignee_phone: string
          consignment_number: string | null
          courier: string
          courier_status: string | null
          created_at: string
          created_by: string | null
          doc_number: string
          height_cm: number | null
          history: NonNullable<Json>
          id: string
          idempotency_key: string | null
          item_summary: string
          last_error: string | null
          length_cm: number | null
          pickup_requested_at: string | null
          pieces: number
          postal_code: string | null
          remarks: string | null
          sale_id: string | null
          shipping_charges: number
          source: string
          status: string
          tracking_number: string | null
          tracking_url: string | null
          updated_at: string
          weight_kg: number
          width_cm: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          additional_parcel?: boolean
          booked_at?: string | null
          city?: string
          city_code?: string | null
          cod_amount?: number
          confirm_token?: string
          confirmation?: string
          consignee_address?: string
          consignee_name?: string
          consignee_phone?: string
          consignment_number?: string | null
          courier: string
          courier_status?: string | null
          created_at?: string
          created_by?: string | null
          doc_number: string
          height_cm?: number | null
          history?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          item_summary?: string
          last_error?: string | null
          length_cm?: number | null
          pickup_requested_at?: string | null
          pieces?: number
          postal_code?: string | null
          remarks?: string | null
          sale_id?: string | null
          shipping_charges?: number
          source?: string
          status?: string
          tracking_number?: string | null
          tracking_url?: string | null
          updated_at?: string
          weight_kg?: number
          width_cm?: number | null
          workspace_id?: string
        }
        Update: {
          account_id?: string | null
          additional_parcel?: boolean
          booked_at?: string | null
          city?: string
          city_code?: string | null
          cod_amount?: number
          confirm_token?: string
          confirmation?: string
          consignee_address?: string
          consignee_name?: string
          consignee_phone?: string
          consignment_number?: string | null
          courier?: string
          courier_status?: string | null
          created_at?: string
          created_by?: string | null
          doc_number?: string
          height_cm?: number | null
          history?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          item_summary?: string
          last_error?: string | null
          length_cm?: number | null
          pickup_requested_at?: string | null
          pieces?: number
          postal_code?: string | null
          remarks?: string | null
          sale_id?: string | null
          shipping_charges?: number
          source?: string
          status?: string
          tracking_number?: string | null
          tracking_url?: string | null
          updated_at?: string
          weight_kg?: number
          width_cm?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_shipments_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "pos_courier_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_shipments_sale_fk"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "pos_sales"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_store_stock: {
        Row: {
          product_id: string
          qty: number
          store_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          product_id: string
          qty?: number
          store_id: string
          workspace_id: string
        }
        Update: {
          product_id?: string
          qty?: number
          store_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_store_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_store_stock_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_stores: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          is_default: boolean
          kind: string
          name: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          kind?: string
          name: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          kind?: string
          name?: string
          workspace_id?: string
        }
        Relationships: []
      }
      pos_transfer_orders: {
        Row: {
          close_note: string | null
          closed_at: string | null
          closed_by: string | null
          created_at: string
          edited_at: string | null
          from_store_id: string
          from_workspace: string
          id: string
          items: NonNullable<Json>
          movement_ref: string | null
          note: string | null
          ref_no: string
          requested_by: string | null
          root_id: string
          status: string
          to_store_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          close_note?: string | null
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          edited_at?: string | null
          from_store_id: string
          from_workspace: string
          id?: string
          items: NonNullable<Json>
          movement_ref?: string | null
          note?: string | null
          ref_no: string
          requested_by?: string | null
          root_id: string
          status?: string
          to_store_id: string
          workspace_id: string
        }
        Update: {
          close_note?: string | null
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          edited_at?: string | null
          from_store_id?: string
          from_workspace?: string
          id?: string
          items?: NonNullable<Json>
          movement_ref?: string | null
          note?: string | null
          ref_no?: string
          requested_by?: string | null
          root_id?: string
          status?: string
          to_store_id?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_transfer_orders_from_store_id_fkey"
            columns: ["from_store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_transfer_orders_to_store_id_fkey"
            columns: ["to_store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      pos_units: {
        Row: {
          created_at: string
          factor: number
          id: string
          name: string
          parent_id: string | null
          short_name: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          factor?: number
          id?: string
          name: string
          parent_id?: string | null
          short_name?: string | null
          workspace_id?: string
        }
        Update: {
          created_at?: string
          factor?: number
          id?: string
          name?: string
          parent_id?: string | null
          short_name?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pos_units_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "pos_units"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          barcode: string | null
          brand: string | null
          category: string | null
          created_at: string
          custom_p100_price: number | null
          custom_p250_price: number | null
          custom_p500_price: number | null
          custom_sale_price: number | null
          id: string
          is_active: boolean
          min_sale_price: number | null
          min_stock: number | null
          name: string
          normalized_name: string
          online_sale_price: number | null
          online_wholesale_price: number | null
          p100_staff_price: number | null
          p250_staff_price: number | null
          p500_staff_price: number | null
          promo_from: string | null
          promo_online_sale_price: number | null
          promo_sale_price: number | null
          promo_to: string | null
          purchase_price: number | null
          sale_price: number
          scope: string
          sku: string | null
          stock: number
          store_id: string | null
          tags: string | null
          tax_percent: number | null
          unit: string
          updated_at: string
          wholesale_min_qty: number | null
          wholesale_price: number | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          barcode?: string | null
          brand?: string | null
          category?: string | null
          created_at?: string
          custom_p100_price?: number | null
          custom_p250_price?: number | null
          custom_p500_price?: number | null
          custom_sale_price?: number | null
          id?: string
          is_active?: boolean
          min_sale_price?: number | null
          min_stock?: number | null
          name: string
          normalized_name: string
          online_sale_price?: number | null
          online_wholesale_price?: number | null
          p100_staff_price?: number | null
          p250_staff_price?: number | null
          p500_staff_price?: number | null
          promo_from?: string | null
          promo_online_sale_price?: number | null
          promo_sale_price?: number | null
          promo_to?: string | null
          purchase_price?: number | null
          sale_price?: number
          scope?: string
          sku?: string | null
          stock?: number
          store_id?: string | null
          tags?: string | null
          tax_percent?: number | null
          unit: string
          updated_at?: string
          wholesale_min_qty?: number | null
          wholesale_price?: number | null
          workspace_id: string
        }
        Update: {
          barcode?: string | null
          brand?: string | null
          category?: string | null
          created_at?: string
          custom_p100_price?: number | null
          custom_p250_price?: number | null
          custom_p500_price?: number | null
          custom_sale_price?: number | null
          id?: string
          is_active?: boolean
          min_sale_price?: number | null
          min_stock?: number | null
          name?: string
          normalized_name?: string
          online_sale_price?: number | null
          online_wholesale_price?: number | null
          p100_staff_price?: number | null
          p250_staff_price?: number | null
          p500_staff_price?: number | null
          promo_from?: string | null
          promo_online_sale_price?: number | null
          promo_sale_price?: number | null
          promo_to?: string | null
          purchase_price?: number | null
          sale_price?: number
          scope?: string
          sku?: string | null
          stock?: number
          store_id?: string | null
          tags?: string | null
          tax_percent?: number | null
          unit?: string
          updated_at?: string
          wholesale_min_qty?: number | null
          wholesale_price?: number | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string | null
          id: string
          is_active: boolean
          role: string
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name?: string | null
          id: string
          is_active?: boolean
          role?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          full_name?: string | null
          id?: string
          is_active?: boolean
          role?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      purchase_items: {
        Row: {
          batch: string | null
          discount: number
          expiry: string | null
          id: string
          line_total: number
          name: string
          product_id: string | null
          purchase_id: string
          qty: number
          rate: number
          tax_amount: number
          tax_percent: number
          unit: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          batch?: string | null
          discount?: number
          expiry?: string | null
          id?: string
          line_total: number
          name: string
          product_id?: string | null
          purchase_id: string
          qty: number
          rate: number
          tax_amount?: number
          tax_percent?: number
          unit?: string | null
          workspace_id: string
        }
        Update: {
          batch?: string | null
          discount?: number
          expiry?: string | null
          id?: string
          line_total?: number
          name?: string
          product_id?: string | null
          purchase_id?: string
          qty?: number
          rate?: number
          tax_amount?: number
          tax_percent?: number
          unit?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_items_purchase_id_fkey"
            columns: ["purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
        ]
      }
      purchases: {
        Row: {
          balance: number
          client_ref: string | null
          created_at: string
          created_by: string | null
          discount_total: number
          doc_number: string
          doc_type: string
          freight: number
          grand_total: number
          id: string
          notes: string | null
          paid_total: number
          payment_status: string
          ref_order_id: string | null
          ref_purchase_id: string | null
          status: string
          subtotal: number
          supplier_bill_no: string | null
          supplier_id: string | null
          supplier_name: string | null
          tax_total: number
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          balance?: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          discount_total?: number
          doc_number: string
          doc_type?: string
          freight?: number
          grand_total?: number
          id?: string
          notes?: string | null
          paid_total?: number
          payment_status?: string
          ref_order_id?: string | null
          ref_purchase_id?: string | null
          status?: string
          subtotal?: number
          supplier_bill_no?: string | null
          supplier_id?: string | null
          supplier_name?: string | null
          tax_total?: number
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          balance?: number
          client_ref?: string | null
          created_at?: string
          created_by?: string | null
          discount_total?: number
          doc_number?: string
          doc_type?: string
          freight?: number
          grand_total?: number
          id?: string
          notes?: string | null
          paid_total?: number
          payment_status?: string
          ref_order_id?: string | null
          ref_purchase_id?: string | null
          status?: string
          subtotal?: number
          supplier_bill_no?: string | null
          supplier_id?: string | null
          supplier_name?: string | null
          tax_total?: number
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchases_ref_order_id_fkey"
            columns: ["ref_order_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_ref_purchase_id_fkey"
            columns: ["ref_purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      signup_requests: {
        Row: {
          approved_at: string | null
          created_at: string
          login_email: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          created_at?: string
          login_email: string
          user_id: string
        }
        Update: {
          approved_at?: string | null
          created_at?: string
          login_email?: string
          user_id?: string
        }
        Relationships: []
      }
      stock_movements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          kind: string
          note: string | null
          product_id: string
          qty: number
          ref_id: string | null
          store_id: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          kind: string
          note?: string | null
          product_id: string
          qty: number
          ref_id?: string | null
          store_id?: string | null
          workspace_id?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          note?: string | null
          product_id?: string
          qty?: number
          ref_id?: string | null
          store_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "pos_stores"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_plans: {
        Row: {
          created_at: string
          currency: string
          features: string
          highlight: boolean
          id: string
          is_active: boolean
          name: string
          period: string
          price: number
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          currency?: string
          features?: string
          highlight?: boolean
          id?: string
          is_active?: boolean
          name: string
          period?: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          currency?: string
          features?: string
          highlight?: boolean
          id?: string
          is_active?: boolean
          name?: string
          period?: string
          price?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          opening_balance: number
          phone: string | null
          updated_at: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          opening_balance?: number
          phone?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          opening_balance?: number
          phone?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      sync_logs: {
        Row: {
          error_count: number
          error_details: Json | null
          id: string
          inserted_count: number
          skipped_count: number
          status: string
          synced_at: string
          total_rows: number
          updated_count: number
          workspace_id: string | null
        }
        ComputedFields: never
        Insert: {
          error_count?: number
          error_details?: Json | null
          id?: string
          inserted_count?: number
          skipped_count?: number
          status?: string
          synced_at?: string
          total_rows?: number
          updated_count?: number
          workspace_id?: string | null
        }
        Update: {
          error_count?: number
          error_details?: Json | null
          id?: string
          inserted_count?: number
          skipped_count?: number
          status?: string
          synced_at?: string
          total_rows?: number
          updated_count?: number
          workspace_id?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
          workspace_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          allowed_sections: NonNullable<Json>
          auto_order_number: boolean
          compact_mode: boolean
          default_city: string
          default_courier_profile_id: string | null
          default_delivery: string
          default_payment_method: string
          default_weight: string
          payment_enabled: boolean
          theme: string
          updated_at: string
          user_id: string
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          allowed_sections?: NonNullable<Json>
          auto_order_number?: boolean
          compact_mode?: boolean
          default_city?: string
          default_courier_profile_id?: string | null
          default_delivery?: string
          default_payment_method?: string
          default_weight?: string
          payment_enabled?: boolean
          theme?: string
          updated_at?: string
          user_id: string
          workspace_id?: string
        }
        Update: {
          allowed_sections?: NonNullable<Json>
          auto_order_number?: boolean
          compact_mode?: boolean
          default_city?: string
          default_courier_profile_id?: string | null
          default_delivery?: string
          default_payment_method?: string
          default_weight?: string
          payment_enabled?: boolean
          theme?: string
          updated_at?: string
          user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      workspace_settings: {
        Row: {
          allowed_sections: NonNullable<Json>
          business_address: string
          business_name: string
          business_phone: string
          currency: string
          default_delivery: string
          default_payment_method: string
          invoice_prefix: string
          order_number_start: number
          updated_at: string
          updated_by: string | null
          workspace_id: string
        }
        ComputedFields: never
        Insert: {
          allowed_sections?: NonNullable<Json>
          business_address?: string
          business_name?: string
          business_phone?: string
          currency?: string
          default_delivery?: string
          default_payment_method?: string
          invoice_prefix?: string
          order_number_start?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id: string
        }
        Update: {
          allowed_sections?: NonNullable<Json>
          business_address?: string
          business_name?: string
          business_phone?: string
          currency?: string
          default_delivery?: string
          default_payment_method?: string
          invoice_prefix?: string
          order_number_start?: number
          updated_at?: string
          updated_by?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      workspace_subscriptions: {
        Row: {
          business_type: string | null
          expires_at: string | null
          features_off: NonNullable<Json>
          pos_enabled: boolean
          updated_at: string
          workspace_id: string
          ws_enabled: boolean
        }
        ComputedFields: never
        Insert: {
          business_type?: string | null
          expires_at?: string | null
          features_off?: NonNullable<Json>
          pos_enabled?: boolean
          updated_at?: string
          workspace_id: string
          ws_enabled?: boolean
        }
        Update: {
          business_type?: string | null
          expires_at?: string | null
          features_off?: NonNullable<Json>
          pos_enabled?: boolean
          updated_at?: string
          workspace_id?: string
          ws_enabled?: boolean
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acc_balances: {
        Args: { _from: string; _to: string }
        Returns: {
          account_id: string
          before_cr: number
          before_dr: number
          cr: number
          dr: number
        }[]
      }
      acc_cancel_draft: { Args: { _id: string }; Returns: undefined }
      acc_delete_account: { Args: { _id: string }; Returns: undefined }
      acc_ensure_accounts: { Args: { _ws: string }; Returns: undefined }
      acc_expense_account: {
        Args: { _cat: string; _ws: string }
        Returns: string
      }
      acc_make_journal: {
        Args: {
          _date: string
          _desc: string
          _lines: Json
          _ref: string
          _reversal_of?: string
          _sid: string
          _stype: string
          _ws: string
        }
        Returns: string
      }
      acc_money: { Args: { _method: string; _ws: string }; Returns: string }
      acc_post_journal: { Args: { _id: string }; Returns: undefined }
      acc_post_source: {
        Args: { _id: string; _type: string }
        Returns: undefined
      }
      acc_reverse_core: {
        Args: { _date: string; _jid: string; _why: string }
        Returns: string
      }
      acc_reverse_journal: {
        Args: { _date: string; _id: string; _reason: string }
        Returns: string
      }
      acc_save_account: { Args: { _p: Json }; Returns: string }
      acc_save_journal: { Args: { _p: Json }; Returns: string }
      acc_save_settings: { Args: { _p: Json }; Returns: undefined }
      acc_sync_all: { Args: Record<PropertyKey, never>; Returns: number }
      acc_sys: { Args: { _key: string; _ws: string }; Returns: string }
      att_recalc_day: {
        Args: { _bio: string; _day: string; _ws: string }
        Returns: undefined
      }
      current_workspace: { Args: Record<PropertyKey, never>; Returns: string }
      firm_root: { Args: { _ws: string }; Returns: string }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_active_team_member: { Args: { _user_id: string }; Returns: boolean }
      is_platform_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      my_subscription: { Args: Record<PropertyKey, never>; Returns: Json }
      next_invoice_number: { Args: Record<PropertyKey, never>; Returns: string }
      next_order_number: { Args: Record<PropertyKey, never>; Returns: string }
      plan_feature_off: { Args: { _keys: string[] }; Returns: boolean }
      pos_add_bank_account: {
        Args: { _name: string; _opening: number }
        Returns: string
      }
      pos_adjust_stock: {
        Args: { _id: string; _kind: string; _note: string; _qty: number }
        Returns: undefined
      }
      pos_apply_bill_customer: {
        Args: { _cust: string; _p: Json; _ws: string }
        Returns: undefined
      }
      pos_bulk_update_products: { Args: { _rows: Json }; Returns: Json }
      pos_can: { Args: { _perm: string }; Returns: boolean }
      pos_cancel_cash_entry: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      pos_cancel_purchase: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      pos_cancel_purchase_order: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      pos_cancel_sale: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      pos_cancel_sale_core: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      pos_cancel_sale_pin: {
        Args: { _id: string; _pin: string; _reason: string }
        Returns: undefined
      }
      pos_cfg_prefix: {
        Args: { _cfg: Json; _def: string; _key: string }
        Returns: string
      }
      pos_close_doc: { Args: { _id: string }; Returns: undefined }
      pos_close_transfer_order: {
        Args: { _id: string; _reason: string; _ref: string }
        Returns: undefined
      }
      pos_commission_payouts_list: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      pos_commission_rates: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_convert_purchase_order: { Args: { _p: Json }; Returns: Json }
      pos_courier_has_plaintext: { Args: { _c: Json }; Returns: boolean }
      pos_create_firm: { Args: { _name: string }; Returns: string }
      pos_create_product: { Args: { _p: Json }; Returns: string }
      pos_create_transfer_order: { Args: { _p: Json }; Returns: Json }
      pos_default_store: { Args: { _ws: string }; Returns: string }
      pos_delete_doc: { Args: { _id: string }; Returns: undefined }
      pos_delete_doc_v2: { Args: { _id: string }; Returns: undefined }
      pos_delete_products: { Args: { _ids: string[] }; Returns: number }
      pos_delete_products_v2: { Args: { _ids: string[] }; Returns: Json }
      pos_delete_recipe: { Args: { _product: string }; Returns: undefined }
      pos_doc_counters_list: {
        Args: Record<PropertyKey, never>
        Returns: {
          kind: string
          last_number: string
          next_no: number
        }[]
      }
      pos_doc_number: {
        Args: { _auto: string; _cfg: Json; _kind: string; _ws: string }
        Returns: string
      }
      pos_doc_prefix: { Args: { _cfg: Json; _kind: string }; Returns: string }
      pos_edit_party_details: {
        Args: { _customer: string; _details: Json; _supplier: string }
        Returns: undefined
      }
      pos_find_customer: {
        Args: { _phone: string; _ws: string }
        Returns: string
      }
      pos_firm_group: {
        Args: { _ws: string }
        Returns: {
          id: string
        }[]
      }
      pos_firm_name: { Args: { _ws: string }; Returns: string }
      pos_fulfil_transfer_order: {
        Args: { _items: Json; _note: string; _ref: string }
        Returns: Json
      }
      pos_is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      pos_list_firm_stores: { Args: { _firm: string }; Returns: Json }
      pos_list_firms: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_list_firms_for: { Args: { _uid: string }; Returns: Json }
      pos_list_salesmen: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_list_stores: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_list_transfer_orders: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_log_event: {
        Args: {
          _action: string
          _details: Json
          _entity: string
          _entity_id: string
        }
        Returns: undefined
      }
      pos_manufacture: {
        Args: { _note: string; _product: string; _qty: number }
        Returns: Json
      }
      pos_manufacture_v2: {
        Args: {
          _loss: number
          _note: string
          _outputs: Json
          _product: string
          _qty: number
        }
        Returns: Json
      }
      pos_mfg_status: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_mfg_unlocked: { Args: Record<PropertyKey, never>; Returns: boolean }
      pos_move_stock: {
        Args: {
          _kind: string
          _note: string
          _product: string
          _qty: number
          _ref: string
          _ws: string
        }
        Returns: undefined
      }
      pos_my_access: { Args: Record<PropertyKey, never>; Returns: Json }
      pos_norm_sto_ref: { Args: { _ref: string }; Returns: string }
      pos_open_transfer_order: { Args: { _ref: string }; Returns: Json }
      pos_party_payment: {
        Args: {
          _amount: number
          _kind: string
          _method: string
          _note: string
          _party: string
          _ref?: string
        }
        Returns: string
      }
      pos_pay_commission: { Args: { _p: Json }; Returns: Json }
      pos_perms: { Args: { _role: string }; Returns: string[] }
      pos_receive_sale_payment: {
        Args: {
          _amount: number
          _method: string
          _note: string
          _ref?: string
          _sale: string
        }
        Returns: Json
      }
      pos_rename_firm: {
        Args: { _id: string; _name: string }
        Returns: undefined
      }
      pos_request_store: { Args: { _ws: string }; Returns: string }
      pos_reserve_doc_number: {
        Args: { _kind: string; _ws: string }
        Returns: string
      }
      pos_reset_demo_workspace: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      pos_restore_backup: {
        Args: { _data: Json; _mode: string }
        Returns: Json
      }
      pos_restore_backup_ws: {
        Args: { _actor: string; _data: Json; _mode: string; _ws: string }
        Returns: Json
      }
      pos_restore_selfref: {
        Args: { _col: string; _rows: Json; _t: string; _ws: string }
        Returns: undefined
      }
      pos_restore_table: {
        Args: {
          _rows: Json
          _strip: string[]
          _t: string
          _upsert?: boolean
          _ws: string
        }
        Returns: number
      }
      pos_role: { Args: { _uid: string }; Returns: string }
      pos_sale_commissions: {
        Args: { _from: string; _to: string }
        Returns: Json
      }
      pos_sale_custom_commission: { Args: { _id: string }; Returns: number }
      pos_salesman_commission_on: { Args: { _ws: string }; Returns: boolean }
      pos_save_cash_count: {
        Args: {
          _counted: number
          _date: string
          _expected: number
          _note: string
        }
        Returns: undefined
      }
      pos_save_cash_entry: { Args: { _p: Json }; Returns: string }
      pos_save_doc_v2: { Args: { _p: Json }; Returns: Json }
      pos_save_doc_v3: { Args: { _p: Json }; Returns: Json }
      pos_save_printers: {
        Args: { _defaults: Json; _printers: Json }
        Returns: undefined
      }
      pos_save_purchase: { Args: { _p: Json }; Returns: Json }
      pos_save_purchase_order: { Args: { _p: Json }; Returns: Json }
      pos_save_recipe: { Args: { _p: Json }; Returns: string }
      pos_save_sale: { Args: { _p: Json }; Returns: Json }
      pos_save_settings: {
        Args: { _config: Json; _pin: string }
        Returns: undefined
      }
      pos_save_store: {
        Args: { _active: boolean; _id: string; _kind: string; _name: string }
        Returns: string
      }
      pos_save_unlinked_return: { Args: { _p: Json }; Returns: Json }
      pos_set_common_products: { Args: { _on: boolean }; Returns: undefined }
      pos_set_doc_counter: {
        Args: { _kind: string; _next: number }
        Returns: undefined
      }
      pos_set_firm_pin: {
        Args: { _firm: string; _pin: string }
        Returns: undefined
      }
      pos_set_member_perms: {
        Args: { _perms: string[]; _user: string }
        Returns: undefined
      }
      pos_set_member_role: {
        Args: { _role: string; _user: string }
        Returns: undefined
      }
      pos_set_member_stores: {
        Args: { _default: string; _stores: string[]; _user: string }
        Returns: undefined
      }
      pos_set_mfg_pin: { Args: { _pin: string }; Returns: undefined }
      pos_set_online_prices: { Args: { _rows: Json }; Returns: number }
      pos_set_product_tags: {
        Args: { _id: string; _tags: string }
        Returns: undefined
      }
      pos_set_salesman_commission: {
        Args: { _pct: number; _user: string }
        Returns: undefined
      }
      pos_set_salesman_commission_on: {
        Args: { _on: boolean }
        Returns: undefined
      }
      pos_store_allowed: { Args: { _store: string }; Returns: boolean }
      pos_switch_firm: {
        Args: { _id: string; _pin?: string }
        Returns: undefined
      }
      pos_transfer_firm_stock: {
        Args: {
          _from_store: string
          _items: Json
          _note: string
          _to_store: string
        }
        Returns: number
      }
      pos_transfer_order_targets: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      pos_transfer_stock:
        | {
            Args: { _from: string; _items: Json; _note: string; _to: string }
            Returns: number
          }
        | { Args: { _products: string[]; _stores: string[] }; Returns: Json }
      pos_update_product: {
        Args: { _id: string; _p: Json }
        Returns: undefined
      }
      pos_update_transfer_order: {
        Args: { _id: string; _p: Json }
        Returns: Json
      }
      pos_user_default_store: { Args: { _ws: string }; Returns: string }
      pos_user_perms: { Args: { _uid: string }; Returns: string[] }
      pos_verify_mfg_pin: { Args: { _pin: string }; Returns: boolean }
      pos_verify_pin: { Args: { _pin: string }; Returns: boolean }
      set_order_number_start: { Args: { _start: number }; Returns: undefined }
      sub_list: { Args: Record<PropertyKey, never>; Returns: Json }
      sub_set: { Args: { _expires: string; _ws: string }; Returns: undefined }
      sub_set_features: {
        Args: { _off: Json; _type: string; _ws: string }
        Returns: undefined
      }
      sub_set_modules: {
        Args: { _pos: boolean; _workspace: boolean; _ws: string }
        Returns: undefined
      }
      ws_active: { Args: { _ws: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "staff"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "staff"],
    },
  },
} as const

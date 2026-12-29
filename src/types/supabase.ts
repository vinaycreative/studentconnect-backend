export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      academic_assignment_targets: {
        Row: {
          assignment_id: string;
          batch_id: string | null;
          enrollment_id: string | null;
          id: string;
          institute_id: string;
        };
        ComputedFields: never;
        Insert: {
          assignment_id: string;
          batch_id?: string | null;
          enrollment_id?: string | null;
          id?: string;
          institute_id: string;
        };
        Update: {
          assignment_id?: string;
          batch_id?: string | null;
          enrollment_id?: string | null;
          id?: string;
          institute_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_assignment_targets_assignment";
            columns: ["institute_id", "assignment_id"];
            isOneToOne: false;
            referencedRelation: "academic_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_assignment_targets_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_assignment_targets_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_assignment_targets_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_assignments: {
        Row: {
          attachments: NonNullable<Json>;
          created_at: string;
          created_by: string;
          description: string | null;
          due_at: string | null;
          id: string;
          institute_id: string;
          max_marks: number | null;
          published_at: string | null;
          status: string;
          subject_id: string | null;
          submission_mode: string;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attachments?: NonNullable<Json>;
          created_at?: string;
          created_by: string;
          description?: string | null;
          due_at?: string | null;
          id?: string;
          institute_id: string;
          max_marks?: number | null;
          published_at?: string | null;
          status?: string;
          subject_id?: string | null;
          submission_mode: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          attachments?: NonNullable<Json>;
          created_at?: string;
          created_by?: string;
          description?: string | null;
          due_at?: string | null;
          id?: string;
          institute_id?: string;
          max_marks?: number | null;
          published_at?: string | null;
          status?: string;
          subject_id?: string | null;
          submission_mode?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_assignments_creator";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_assignments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_assignments_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_attendance_events: {
        Row: {
          actor_member_id: string;
          after_state: NonNullable<Json>;
          attendance_record_id: string | null;
          attendance_session_id: string;
          before_state: NonNullable<Json>;
          created_at: string;
          event_type: string;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_member_id: string;
          after_state?: NonNullable<Json>;
          attendance_record_id?: string | null;
          attendance_session_id: string;
          before_state?: NonNullable<Json>;
          created_at?: string;
          event_type: string;
          id?: string;
          idempotency_key?: string | null;
          institute_id: string;
          reason?: string | null;
        };
        Update: {
          actor_member_id?: string;
          after_state?: NonNullable<Json>;
          attendance_record_id?: string | null;
          attendance_session_id?: string;
          before_state?: NonNullable<Json>;
          created_at?: string;
          event_type?: string;
          id?: string;
          idempotency_key?: string | null;
          institute_id?: string;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "academic_attendance_events_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_events_actor";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_events_record";
            columns: ["institute_id", "attendance_record_id"];
            isOneToOne: false;
            referencedRelation: "academic_student_attendance";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_events_session";
            columns: ["institute_id", "attendance_session_id"];
            isOneToOne: false;
            referencedRelation: "academic_attendance_sessions";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_attendance_sessions: {
        Row: {
          attendance_date: string;
          attendance_type: string;
          batch_id: string;
          created_at: string;
          finalized_at: string | null;
          finalized_by: string | null;
          id: string;
          institute_id: string;
          lecture_id: string | null;
          marked_by: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attendance_date: string;
          attendance_type: string;
          batch_id: string;
          created_at?: string;
          finalized_at?: string | null;
          finalized_by?: string | null;
          id?: string;
          institute_id: string;
          lecture_id?: string | null;
          marked_by: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          attendance_date?: string;
          attendance_type?: string;
          batch_id?: string;
          created_at?: string;
          finalized_at?: string | null;
          finalized_by?: string | null;
          id?: string;
          institute_id?: string;
          lecture_id?: string | null;
          marked_by?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_attendance_sessions_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_sessions_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_sessions_finalized_by";
            columns: ["institute_id", "finalized_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_sessions_lecture_batch";
            columns: ["institute_id", "lecture_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_lectures";
            referencedColumns: ["institute_id", "id", "batch_id"];
          },
          {
            foreignKeyName: "fk_academic_attendance_sessions_marked_by";
            columns: ["institute_id", "marked_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_batches: {
        Row: {
          branch_id: string;
          capacity: number | null;
          code: string;
          course_id: string;
          created_at: string;
          description: string | null;
          end_date: string | null;
          id: string;
          institute_id: string;
          name: string;
          session_id: string | null;
          start_date: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          capacity?: number | null;
          code: string;
          course_id: string;
          created_at?: string;
          description?: string | null;
          end_date?: string | null;
          id?: string;
          institute_id: string;
          name: string;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          branch_id?: string;
          capacity?: number | null;
          code?: string;
          course_id?: string;
          created_at?: string;
          description?: string | null;
          end_date?: string | null;
          id?: string;
          institute_id?: string;
          name?: string;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_batches_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_batches_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_batches_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_batches_session";
            columns: ["institute_id", "session_id"];
            isOneToOne: false;
            referencedRelation: "academic_sessions";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_course_branches: {
        Row: {
          branch_id: string;
          course_id: string;
          created_at: string;
          fee_override: number | null;
          institute_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          course_id: string;
          created_at?: string;
          fee_override?: number | null;
          institute_id: string;
          updated_at?: string;
        };
        Update: {
          branch_id?: string;
          course_id?: string;
          created_at?: string;
          fee_override?: number | null;
          institute_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_course_branches_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_course_branches_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_course_branches_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_course_subjects: {
        Row: {
          course_id: string;
          institute_id: string;
          sort_order: number;
          subject_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          institute_id: string;
          sort_order?: number;
          subject_id: string;
        };
        Update: {
          course_id?: string;
          institute_id?: string;
          sort_order?: number;
          subject_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_course_subjects_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_course_subjects_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_course_subjects_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_courses: {
        Row: {
          base_fee: number;
          branch_availability_type: string;
          code: string;
          created_at: string;
          description: string | null;
          duration_unit: string | null;
          duration_value: number | null;
          id: string;
          institute_id: string;
          name: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          base_fee: number;
          branch_availability_type?: string;
          code: string;
          created_at?: string;
          description?: string | null;
          duration_unit?: string | null;
          duration_value?: number | null;
          id?: string;
          institute_id: string;
          name: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          base_fee?: number;
          branch_availability_type?: string;
          code?: string;
          created_at?: string;
          description?: string | null;
          duration_unit?: string | null;
          duration_value?: number | null;
          id?: string;
          institute_id?: string;
          name?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_courses_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_exam_attempt_answers: {
        Row: {
          attempt_id: string;
          awarded_marks: number | null;
          evaluation_status: string | null;
          id: string;
          institute_id: string;
          marked_for_review: boolean;
          question_snapshot_id: string;
          saved_at: string;
          selected_option_ids: string[];
          version: number;
        };
        ComputedFields: never;
        Insert: {
          attempt_id: string;
          awarded_marks?: number | null;
          evaluation_status?: string | null;
          id?: string;
          institute_id: string;
          marked_for_review?: boolean;
          question_snapshot_id: string;
          saved_at?: string;
          selected_option_ids?: string[];
          version?: number;
        };
        Update: {
          attempt_id?: string;
          awarded_marks?: number | null;
          evaluation_status?: string | null;
          id?: string;
          institute_id?: string;
          marked_for_review?: boolean;
          question_snapshot_id?: string;
          saved_at?: string;
          selected_option_ids?: string[];
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_attempt_answer_attempt";
            columns: ["institute_id", "attempt_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_attempts";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_attempt_answer_question";
            columns: ["institute_id", "question_snapshot_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_question_snapshots";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_attempts: {
        Row: {
          attempt_number: number;
          attempted_questions: number | null;
          batch_assignment_id: string;
          correct_answers: number | null;
          created_at: string;
          deadline_at: string | null;
          enrollment_id: string;
          evaluated_at: string | null;
          exam_id: string;
          id: string;
          incorrect_answers: number | null;
          institute_id: string;
          maximum_marks: number | null;
          negative_marks: number | null;
          obtained_marks: number | null;
          option_order: NonNullable<Json>;
          percentage: number | null;
          positive_marks: number | null;
          question_order: string[];
          started_at: string;
          status: string;
          student_id: string;
          submitted_at: string | null;
          total_questions: number | null;
          unanswered_questions: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_number: number;
          attempted_questions?: number | null;
          batch_assignment_id: string;
          correct_answers?: number | null;
          created_at?: string;
          deadline_at?: string | null;
          enrollment_id: string;
          evaluated_at?: string | null;
          exam_id: string;
          id?: string;
          incorrect_answers?: number | null;
          institute_id: string;
          maximum_marks?: number | null;
          negative_marks?: number | null;
          obtained_marks?: number | null;
          option_order?: NonNullable<Json>;
          percentage?: number | null;
          positive_marks?: number | null;
          question_order: string[];
          started_at?: string;
          status?: string;
          student_id: string;
          submitted_at?: string | null;
          total_questions?: number | null;
          unanswered_questions?: number | null;
          updated_at?: string;
        };
        Update: {
          attempt_number?: number;
          attempted_questions?: number | null;
          batch_assignment_id?: string;
          correct_answers?: number | null;
          created_at?: string;
          deadline_at?: string | null;
          enrollment_id?: string;
          evaluated_at?: string | null;
          exam_id?: string;
          id?: string;
          incorrect_answers?: number | null;
          institute_id?: string;
          maximum_marks?: number | null;
          negative_marks?: number | null;
          obtained_marks?: number | null;
          option_order?: NonNullable<Json>;
          percentage?: number | null;
          positive_marks?: number | null;
          question_order?: string[];
          started_at?: string;
          status?: string;
          student_id?: string;
          submitted_at?: string | null;
          total_questions?: number | null;
          unanswered_questions?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_exam_attempts_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_attempt_assignment";
            columns: ["institute_id", "batch_assignment_id"];
            isOneToOne: false;
            referencedRelation: "student_batch_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_attempt_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_attempt_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_attempt_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_batches: {
        Row: {
          batch_id: string;
          exam_id: string;
          institute_id: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          exam_id: string;
          institute_id: string;
        };
        Update: {
          batch_id?: string;
          exam_id?: string;
          institute_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_exam_batches_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exam_batches_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exam_batches_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_exam_question_links: {
        Row: {
          created_at: string;
          exam_id: string;
          exam_subject_id: string;
          institute_id: string;
          marks: number;
          negative_marks: number;
          question_id: string;
          question_order: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          exam_id: string;
          exam_subject_id: string;
          institute_id: string;
          marks: number;
          negative_marks?: number;
          question_id: string;
          question_order: number;
        };
        Update: {
          created_at?: string;
          exam_id?: string;
          exam_subject_id?: string;
          institute_id?: string;
          marks?: number;
          negative_marks?: number;
          question_id?: string;
          question_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_question_link_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_question_link_paper";
            columns: ["institute_id", "exam_subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_subjects";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_question_link_question";
            columns: ["institute_id", "question_id"];
            isOneToOne: false;
            referencedRelation: "academic_questions";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_question_snapshots: {
        Row: {
          content: NonNullable<Json>;
          correct_option_ids: string[];
          created_at: string;
          exam_id: string;
          exam_subject_id: string;
          explanation: Json | null;
          id: string;
          institute_id: string;
          marks: number;
          negative_marks: number;
          options: NonNullable<Json>;
          question_order: number;
          question_type: string;
          source_question_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          content: NonNullable<Json>;
          correct_option_ids: string[];
          created_at?: string;
          exam_id: string;
          exam_subject_id: string;
          explanation?: Json | null;
          id?: string;
          institute_id: string;
          marks: number;
          negative_marks?: number;
          options: NonNullable<Json>;
          question_order: number;
          question_type: string;
          source_question_id?: string | null;
        };
        Update: {
          content?: NonNullable<Json>;
          correct_option_ids?: string[];
          created_at?: string;
          exam_id?: string;
          exam_subject_id?: string;
          explanation?: Json | null;
          id?: string;
          institute_id?: string;
          marks?: number;
          negative_marks?: number;
          options?: NonNullable<Json>;
          question_order?: number;
          question_type?: string;
          source_question_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_snapshot_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_snapshot_paper";
            columns: ["institute_id", "exam_subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_subjects";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_snapshot_source";
            columns: ["institute_id", "source_question_id"];
            isOneToOne: false;
            referencedRelation: "academic_questions";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_ranking_entries: {
        Row: {
          batch_assignment_id: string;
          batch_id: string;
          branch_id: string;
          enrollment_id: string;
          id: string;
          institute_id: string;
          maximum_marks: number;
          obtained_marks: number;
          percentage: number;
          rank: number;
          ranking_id: string;
          student_id: string;
        };
        ComputedFields: never;
        Insert: {
          batch_assignment_id: string;
          batch_id: string;
          branch_id: string;
          enrollment_id: string;
          id?: string;
          institute_id: string;
          maximum_marks: number;
          obtained_marks: number;
          percentage: number;
          rank: number;
          ranking_id: string;
          student_id: string;
        };
        Update: {
          batch_assignment_id?: string;
          batch_id?: string;
          branch_id?: string;
          enrollment_id?: string;
          id?: string;
          institute_id?: string;
          maximum_marks?: number;
          obtained_marks?: number;
          percentage?: number;
          rank?: number;
          ranking_id?: string;
          student_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_rank_entry_assignment";
            columns: ["institute_id", "batch_assignment_id"];
            isOneToOne: false;
            referencedRelation: "student_batch_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_entry_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_entry_run";
            columns: ["institute_id", "ranking_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_rankings";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_entry_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_rankings: {
        Row: {
          batch_id: string | null;
          branch_id: string | null;
          exam_id: string;
          finalized_at: string;
          finalized_by: string;
          id: string;
          institute_id: string;
          participant_count: number;
          refinalization_reason: string | null;
          scope_type: string;
          status: string;
          superseded_at: string | null;
          superseded_by: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          branch_id?: string | null;
          exam_id: string;
          finalized_at?: string;
          finalized_by: string;
          id?: string;
          institute_id: string;
          participant_count: number;
          refinalization_reason?: string | null;
          scope_type: string;
          status?: string;
          superseded_at?: string | null;
          superseded_by?: string | null;
          version: number;
        };
        Update: {
          batch_id?: string | null;
          branch_id?: string | null;
          exam_id?: string;
          finalized_at?: string;
          finalized_by?: string;
          id?: string;
          institute_id?: string;
          participant_count?: number;
          refinalization_reason?: string | null;
          scope_type?: string;
          status?: string;
          superseded_at?: string | null;
          superseded_by?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_rank_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_finalizer";
            columns: ["institute_id", "finalized_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_rank_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_exam_rank_superseded_by";
            columns: ["institute_id", "superseded_by"];
            isOneToOne: false;
            referencedRelation: "academic_exam_rankings";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_result_events: {
        Row: {
          actor_member_id: string | null;
          created_at: string;
          event_type: string;
          exam_id: string;
          id: string;
          institute_id: string;
          new_state: Json | null;
          previous_state: Json | null;
          reason: string | null;
          result_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_member_id?: string | null;
          created_at?: string;
          event_type: string;
          exam_id: string;
          id?: string;
          institute_id: string;
          new_state?: Json | null;
          previous_state?: Json | null;
          reason?: string | null;
          result_id?: string | null;
        };
        Update: {
          actor_member_id?: string | null;
          created_at?: string;
          event_type?: string;
          exam_id?: string;
          id?: string;
          institute_id?: string;
          new_state?: Json | null;
          previous_state?: Json | null;
          reason?: string | null;
          result_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_exam_result_events_actor";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exam_result_events_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exam_result_events_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_exam_result_events_result";
            columns: ["institute_id", "result_id"];
            isOneToOne: false;
            referencedRelation: "academic_student_exam_results";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_reward_awards: {
        Row: {
          cancellation_reason: string | null;
          confirmed_at: string | null;
          confirmed_by: string | null;
          created_at: string;
          distributed_at: string | null;
          distributed_by: string | null;
          id: string;
          institute_id: string;
          ranking_entry_id: string;
          ranking_id: string;
          reward_id: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          cancellation_reason?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          created_at?: string;
          distributed_at?: string | null;
          distributed_by?: string | null;
          id?: string;
          institute_id: string;
          ranking_entry_id: string;
          ranking_id: string;
          reward_id: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          cancellation_reason?: string | null;
          confirmed_at?: string | null;
          confirmed_by?: string | null;
          created_at?: string;
          distributed_at?: string | null;
          distributed_by?: string | null;
          id?: string;
          institute_id?: string;
          ranking_entry_id?: string;
          ranking_id?: string;
          reward_id?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_award_confirmer";
            columns: ["institute_id", "confirmed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_award_distributor";
            columns: ["institute_id", "distributed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_award_entry";
            columns: ["institute_id", "ranking_entry_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_ranking_entries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_award_ranking";
            columns: ["institute_id", "ranking_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_rankings";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_award_reward";
            columns: ["institute_id", "reward_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_rewards";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_rewards: {
        Row: {
          batch_id: string | null;
          branch_id: string | null;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          created_at: string;
          created_by: string;
          currency: string | null;
          description: string | null;
          exam_id: string;
          id: string;
          institute_id: string;
          name: string;
          published_at: string | null;
          rank_from: number;
          rank_through: number;
          scope_type: string;
          status: string;
          value_amount: number | null;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          branch_id?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          created_at?: string;
          created_by: string;
          currency?: string | null;
          description?: string | null;
          exam_id: string;
          id?: string;
          institute_id: string;
          name: string;
          published_at?: string | null;
          rank_from: number;
          rank_through: number;
          scope_type: string;
          status?: string;
          value_amount?: number | null;
        };
        Update: {
          batch_id?: string | null;
          branch_id?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          created_at?: string;
          created_by?: string;
          currency?: string | null;
          description?: string | null;
          exam_id?: string;
          id?: string;
          institute_id?: string;
          name?: string;
          published_at?: string | null;
          rank_from?: number;
          rank_through?: number;
          scope_type?: string;
          status?: string;
          value_amount?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_exam_reward_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_reward_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_reward_canceller";
            columns: ["institute_id", "cancelled_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_reward_creator";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_reward_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exam_subjects: {
        Row: {
          created_at: string;
          ends_at: string | null;
          exam_id: string;
          id: string;
          institute_id: string;
          instructions: string | null;
          max_marks: number;
          passing_marks: number | null;
          sort_order: number;
          starts_at: string | null;
          subject_id: string | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          ends_at?: string | null;
          exam_id: string;
          id?: string;
          institute_id: string;
          instructions?: string | null;
          max_marks: number;
          passing_marks?: number | null;
          sort_order?: number;
          starts_at?: string | null;
          subject_id?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          ends_at?: string | null;
          exam_id?: string;
          id?: string;
          institute_id?: string;
          instructions?: string | null;
          max_marks?: number;
          passing_marks?: number | null;
          sort_order?: number;
          starts_at?: string | null;
          subject_id?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_exam_subjects_exam";
            columns: ["institute_id", "exam_id"];
            isOneToOne: false;
            referencedRelation: "academic_exams";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exam_subjects_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_exam_subjects_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_exams: {
        Row: {
          answer_visibility: string;
          availability_ends_at: string | null;
          availability_starts_at: string | null;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          completed_at: string | null;
          completed_by: string | null;
          created_at: string;
          created_by: string;
          delivery_mode: string;
          description: string | null;
          duration_minutes: number | null;
          end_date: string;
          exam_type: string;
          id: string;
          institute_id: string;
          max_attempts: number;
          name: string;
          purpose: string;
          ranking_scopes: string[];
          ranking_visibility: string;
          rankings_enabled: boolean;
          result_visibility: string;
          results_published_at: string | null;
          results_published_by: string | null;
          scheduled_at: string | null;
          scheduled_by: string | null;
          shuffle_options: boolean;
          shuffle_questions: boolean;
          start_date: string;
          started_at: string | null;
          started_by: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          answer_visibility?: string;
          availability_ends_at?: string | null;
          availability_starts_at?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          created_by: string;
          delivery_mode?: string;
          description?: string | null;
          duration_minutes?: number | null;
          end_date: string;
          exam_type: string;
          id?: string;
          institute_id: string;
          max_attempts?: number;
          name: string;
          purpose?: string;
          ranking_scopes?: string[];
          ranking_visibility?: string;
          rankings_enabled?: boolean;
          result_visibility?: string;
          results_published_at?: string | null;
          results_published_by?: string | null;
          scheduled_at?: string | null;
          scheduled_by?: string | null;
          shuffle_options?: boolean;
          shuffle_questions?: boolean;
          start_date: string;
          started_at?: string | null;
          started_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          answer_visibility?: string;
          availability_ends_at?: string | null;
          availability_starts_at?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          created_at?: string;
          created_by?: string;
          delivery_mode?: string;
          description?: string | null;
          duration_minutes?: number | null;
          end_date?: string;
          exam_type?: string;
          id?: string;
          institute_id?: string;
          max_attempts?: number;
          name?: string;
          purpose?: string;
          ranking_scopes?: string[];
          ranking_visibility?: string;
          rankings_enabled?: boolean;
          result_visibility?: string;
          results_published_at?: string | null;
          results_published_by?: string | null;
          scheduled_at?: string | null;
          scheduled_by?: string | null;
          shuffle_options?: boolean;
          shuffle_questions?: boolean;
          start_date?: string;
          started_at?: string | null;
          started_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_exams_cancelled_by";
            columns: ["institute_id", "cancelled_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exams_completed_by";
            columns: ["institute_id", "completed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exams_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exams_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_exams_results_published_by";
            columns: ["institute_id", "results_published_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exams_scheduled_by";
            columns: ["institute_id", "scheduled_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_exams_started_by";
            columns: ["institute_id", "started_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_holidays: {
        Row: {
          branch_id: string | null;
          created_at: string;
          created_by: string;
          description: string | null;
          end_date: string;
          id: string;
          institute_id: string;
          name: string;
          start_date: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id?: string | null;
          created_at?: string;
          created_by: string;
          description?: string | null;
          end_date: string;
          id?: string;
          institute_id: string;
          name: string;
          start_date: string;
          updated_at?: string;
        };
        Update: {
          branch_id?: string | null;
          created_at?: string;
          created_by?: string;
          description?: string | null;
          end_date?: string;
          id?: string;
          institute_id?: string;
          name?: string;
          start_date?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_holidays_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_holidays_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_holidays_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_lectures: {
        Row: {
          batch_id: string;
          cancellation_reason: string | null;
          classroom_id: string | null;
          created_at: string;
          ends_at: string;
          id: string;
          institute_id: string;
          notes: string | null;
          original_local_date: string | null;
          original_starts_at: string | null;
          professor_id: string;
          starts_at: string;
          status: string;
          subject_id: string | null;
          timetable_id: string | null;
          title: string | null;
          topic: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          cancellation_reason?: string | null;
          classroom_id?: string | null;
          created_at?: string;
          ends_at: string;
          id?: string;
          institute_id: string;
          notes?: string | null;
          original_local_date?: string | null;
          original_starts_at?: string | null;
          professor_id: string;
          starts_at: string;
          status?: string;
          subject_id?: string | null;
          timetable_id?: string | null;
          title?: string | null;
          topic?: string | null;
          updated_at?: string;
        };
        Update: {
          batch_id?: string;
          cancellation_reason?: string | null;
          classroom_id?: string | null;
          created_at?: string;
          ends_at?: string;
          id?: string;
          institute_id?: string;
          notes?: string | null;
          original_local_date?: string | null;
          original_starts_at?: string | null;
          professor_id?: string;
          starts_at?: string;
          status?: string;
          subject_id?: string | null;
          timetable_id?: string | null;
          title?: string | null;
          topic?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_lectures_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_classroom";
            columns: ["institute_id", "classroom_id"];
            isOneToOne: false;
            referencedRelation: "institute_classrooms";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_professor";
            columns: ["institute_id", "professor_id"];
            isOneToOne: false;
            referencedRelation: "institute_professors";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_timetable";
            columns: ["institute_id", "timetable_id"];
            isOneToOne: false;
            referencedRelation: "academic_timetables";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_lectures_timetable_batch";
            columns: ["institute_id", "timetable_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_timetables";
            referencedColumns: ["institute_id", "id", "batch_id"];
          },
        ];
      };
      academic_material_targets: {
        Row: {
          batch_id: string | null;
          course_id: string | null;
          id: string;
          institute_id: string;
          material_id: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id?: string | null;
          course_id?: string | null;
          id?: string;
          institute_id: string;
          material_id: string;
        };
        Update: {
          batch_id?: string | null;
          course_id?: string | null;
          id?: string;
          institute_id?: string;
          material_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_material_targets_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_material_targets_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_material_targets_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_material_targets_material";
            columns: ["institute_id", "material_id"];
            isOneToOne: false;
            referencedRelation: "academic_materials";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_materials: {
        Row: {
          created_at: string;
          created_by: string;
          description: string | null;
          external_url: string | null;
          file_id: string | null;
          id: string;
          institute_id: string;
          published_at: string | null;
          resource_type: string;
          status: string;
          subject_id: string | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          description?: string | null;
          external_url?: string | null;
          file_id?: string | null;
          id?: string;
          institute_id: string;
          published_at?: string | null;
          resource_type: string;
          status?: string;
          subject_id?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description?: string | null;
          external_url?: string | null;
          file_id?: string | null;
          id?: string;
          institute_id?: string;
          published_at?: string | null;
          resource_type?: string;
          status?: string;
          subject_id?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_materials_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_materials_file";
            columns: ["institute_id", "file_id"];
            isOneToOne: false;
            referencedRelation: "shared_files";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_materials_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_materials_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_professor_batch_assignments: {
        Row: {
          batch_id: string;
          created_at: string;
          end_date: string | null;
          id: string;
          institute_id: string;
          professor_id: string;
          start_date: string;
          status: string;
          subject_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          created_at?: string;
          end_date?: string | null;
          id?: string;
          institute_id: string;
          professor_id: string;
          start_date: string;
          status?: string;
          subject_id?: string | null;
          updated_at?: string;
        };
        Update: {
          batch_id?: string;
          created_at?: string;
          end_date?: string | null;
          id?: string;
          institute_id?: string;
          professor_id?: string;
          start_date?: string;
          status?: string;
          subject_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_prof_batch_assign_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_prof_batch_assign_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_prof_batch_assign_professor";
            columns: ["institute_id", "professor_id"];
            isOneToOne: false;
            referencedRelation: "institute_professors";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_prof_batch_assign_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_professor_subjects: {
        Row: {
          institute_id: string;
          professor_id: string;
          subject_id: string;
        };
        ComputedFields: never;
        Insert: {
          institute_id: string;
          professor_id: string;
          subject_id: string;
        };
        Update: {
          institute_id?: string;
          professor_id?: string;
          subject_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_professor_subjects_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_professor_subjects_professor";
            columns: ["institute_id", "professor_id"];
            isOneToOne: false;
            referencedRelation: "institute_professors";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_professor_subjects_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_questions: {
        Row: {
          content: NonNullable<Json>;
          correct_option_ids: string[];
          created_at: string;
          created_by: string;
          default_marks: number;
          default_negative_marks: number;
          explanation: Json | null;
          id: string;
          institute_id: string;
          options: NonNullable<Json>;
          question_type: string;
          status: string;
          subject_id: string;
          updated_at: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          content: NonNullable<Json>;
          correct_option_ids: string[];
          created_at?: string;
          created_by: string;
          default_marks?: number;
          default_negative_marks?: number;
          explanation?: Json | null;
          id?: string;
          institute_id: string;
          options: NonNullable<Json>;
          question_type: string;
          status?: string;
          subject_id: string;
          updated_at?: string;
          version?: number;
        };
        Update: {
          content?: NonNullable<Json>;
          correct_option_ids?: string[];
          created_at?: string;
          created_by?: string;
          default_marks?: number;
          default_negative_marks?: number;
          explanation?: Json | null;
          id?: string;
          institute_id?: string;
          options?: NonNullable<Json>;
          question_type?: string;
          status?: string;
          subject_id?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "academic_questions_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_questions_creator";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_questions_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_sessions: {
        Row: {
          created_at: string;
          end_date: string;
          id: string;
          institute_id: string;
          name: string;
          start_date: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          end_date: string;
          id?: string;
          institute_id: string;
          name: string;
          start_date: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          end_date?: string;
          id?: string;
          institute_id?: string;
          name?: string;
          start_date?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_sessions_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_student_assignment_submissions: {
        Row: {
          assignment_id: string;
          attachments: NonNullable<Json>;
          batch_assignment_id: string | null;
          created_at: string;
          enrollment_id: string;
          evaluated_at: string | null;
          evaluated_by: string | null;
          feedback: string | null;
          id: string;
          institute_id: string;
          marks_obtained: number | null;
          status: string;
          submission_text: string | null;
          submission_type: string;
          submitted_at: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          assignment_id: string;
          attachments?: NonNullable<Json>;
          batch_assignment_id?: string | null;
          created_at?: string;
          enrollment_id: string;
          evaluated_at?: string | null;
          evaluated_by?: string | null;
          feedback?: string | null;
          id?: string;
          institute_id: string;
          marks_obtained?: number | null;
          status?: string;
          submission_text?: string | null;
          submission_type: string;
          submitted_at?: string;
          updated_at?: string;
        };
        Update: {
          assignment_id?: string;
          attachments?: NonNullable<Json>;
          batch_assignment_id?: string | null;
          created_at?: string;
          enrollment_id?: string;
          evaluated_at?: string | null;
          evaluated_by?: string | null;
          feedback?: string | null;
          id?: string;
          institute_id?: string;
          marks_obtained?: number | null;
          status?: string;
          submission_text?: string | null;
          submission_type?: string;
          submitted_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_student_assignment_submissions_assignment";
            columns: ["institute_id", "assignment_id"];
            isOneToOne: false;
            referencedRelation: "academic_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_assignment_submissions_batch_assignment";
            columns: ["institute_id", "batch_assignment_id"];
            isOneToOne: false;
            referencedRelation: "student_batch_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_assignment_submissions_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_assignment_submissions_evaluator";
            columns: ["institute_id", "evaluated_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_assignment_submissions_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_student_attendance: {
        Row: {
          attendance_session_id: string;
          batch_assignment_id: string;
          id: string;
          institute_id: string;
          marked_at: string;
          marked_by: string;
          remarks: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attendance_session_id: string;
          batch_assignment_id: string;
          id?: string;
          institute_id: string;
          marked_at?: string;
          marked_by: string;
          remarks?: string | null;
          status: string;
          updated_at?: string;
        };
        Update: {
          attendance_session_id?: string;
          batch_assignment_id?: string;
          id?: string;
          institute_id?: string;
          marked_at?: string;
          marked_by?: string;
          remarks?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_student_attendance_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_student_attendance_assignment";
            columns: ["institute_id", "batch_assignment_id"];
            isOneToOne: false;
            referencedRelation: "student_batch_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_attendance_marked_by";
            columns: ["institute_id", "marked_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_attendance_session";
            columns: ["institute_id", "attendance_session_id"];
            isOneToOne: false;
            referencedRelation: "academic_attendance_sessions";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_student_exam_results: {
        Row: {
          attendance_status: string;
          batch_assignment_id: string;
          created_at: string;
          enrollment_id: string;
          entered_by: string | null;
          exam_subject_id: string;
          id: string;
          institute_id: string;
          marks_obtained: number | null;
          remarks: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          source_attempt_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attendance_status?: string;
          batch_assignment_id: string;
          created_at?: string;
          enrollment_id: string;
          entered_by?: string | null;
          exam_subject_id: string;
          id?: string;
          institute_id: string;
          marks_obtained?: number | null;
          remarks?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          source_attempt_id?: string | null;
          updated_at?: string;
        };
        Update: {
          attendance_status?: string;
          batch_assignment_id?: string;
          created_at?: string;
          enrollment_id?: string;
          entered_by?: string | null;
          exam_subject_id?: string;
          id?: string;
          institute_id?: string;
          marks_obtained?: number | null;
          remarks?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          source_attempt_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_student_exam_results_batch_assignment";
            columns: ["institute_id", "batch_assignment_id"];
            isOneToOne: false;
            referencedRelation: "student_batch_assignments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_exam_results_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_exam_results_entered_by";
            columns: ["institute_id", "entered_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_exam_results_exam_subject";
            columns: ["institute_id", "exam_subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_subjects";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_student_exam_results_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_student_exam_results_reviewed_by";
            columns: ["institute_id", "reviewed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_exam_result_source_attempt";
            columns: ["institute_id", "source_attempt_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_attempts";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      academic_subjects: {
        Row: {
          code: string;
          created_at: string;
          description: string | null;
          id: string;
          institute_id: string;
          name: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id: string;
          name: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id?: string;
          name?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_academic_subjects_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      academic_timetables: {
        Row: {
          batch_id: string;
          classroom_id: string | null;
          created_at: string;
          created_by: string;
          day_of_week: number;
          effective_from: string;
          effective_until: string | null;
          end_time: string;
          id: string;
          institute_id: string;
          professor_id: string;
          start_time: string;
          status: string;
          subject_id: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          classroom_id?: string | null;
          created_at?: string;
          created_by: string;
          day_of_week: number;
          effective_from: string;
          effective_until?: string | null;
          end_time: string;
          id?: string;
          institute_id: string;
          professor_id: string;
          start_time: string;
          status?: string;
          subject_id?: string | null;
          updated_at?: string;
        };
        Update: {
          batch_id?: string;
          classroom_id?: string | null;
          created_at?: string;
          created_by?: string;
          day_of_week?: number;
          effective_from?: string;
          effective_until?: string | null;
          end_time?: string;
          id?: string;
          institute_id?: string;
          professor_id?: string;
          start_time?: string;
          status?: string;
          subject_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "academic_timetables_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_academic_timetables_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_timetables_classroom";
            columns: ["institute_id", "classroom_id"];
            isOneToOne: false;
            referencedRelation: "institute_classrooms";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_timetables_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_timetables_professor";
            columns: ["institute_id", "professor_id"];
            isOneToOne: false;
            referencedRelation: "institute_professors";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_academic_timetables_subject";
            columns: ["institute_id", "subject_id"];
            isOneToOne: false;
            referencedRelation: "academic_subjects";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      admission_drafts: {
        Row: {
          admission_date: string | null;
          batch_id: string | null;
          branch_id: string | null;
          completed_at: string | null;
          completed_by: string | null;
          completed_enrollment_id: string | null;
          completed_fee_agreement_id: string | null;
          completed_student_id: string | null;
          completion_idempotency_key: string | null;
          course_id: string | null;
          created_at: string;
          created_by: string;
          current_step: number;
          discard_reason: string | null;
          discarded_at: string | null;
          discarded_by: string | null;
          enquiry_id: string | null;
          entry_type: string;
          expected_end_date: string | null;
          fee_payload: NonNullable<Json>;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          intended_payment_payload: NonNullable<Json>;
          notes: string | null;
          observed_base_amount: number | null;
          revision: number;
          roll_number: string | null;
          session_id: string | null;
          start_date: string | null;
          status: string;
          student_id: string | null;
          student_payload: NonNullable<Json>;
          updated_at: string;
          updated_by: string;
        };
        ComputedFields: never;
        Insert: {
          admission_date?: string | null;
          batch_id?: string | null;
          branch_id?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          completed_enrollment_id?: string | null;
          completed_fee_agreement_id?: string | null;
          completed_student_id?: string | null;
          completion_idempotency_key?: string | null;
          course_id?: string | null;
          created_at?: string;
          created_by: string;
          current_step?: number;
          discard_reason?: string | null;
          discarded_at?: string | null;
          discarded_by?: string | null;
          enquiry_id?: string | null;
          entry_type: string;
          expected_end_date?: string | null;
          fee_payload?: NonNullable<Json>;
          id?: string;
          idempotency_key?: string | null;
          institute_id: string;
          intended_payment_payload?: NonNullable<Json>;
          notes?: string | null;
          observed_base_amount?: number | null;
          revision?: number;
          roll_number?: string | null;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          student_id?: string | null;
          student_payload?: NonNullable<Json>;
          updated_at?: string;
          updated_by: string;
        };
        Update: {
          admission_date?: string | null;
          batch_id?: string | null;
          branch_id?: string | null;
          completed_at?: string | null;
          completed_by?: string | null;
          completed_enrollment_id?: string | null;
          completed_fee_agreement_id?: string | null;
          completed_student_id?: string | null;
          completion_idempotency_key?: string | null;
          course_id?: string | null;
          created_at?: string;
          created_by?: string;
          current_step?: number;
          discard_reason?: string | null;
          discarded_at?: string | null;
          discarded_by?: string | null;
          enquiry_id?: string | null;
          entry_type?: string;
          expected_end_date?: string | null;
          fee_payload?: NonNullable<Json>;
          id?: string;
          idempotency_key?: string | null;
          institute_id?: string;
          intended_payment_payload?: NonNullable<Json>;
          notes?: string | null;
          observed_base_amount?: number | null;
          revision?: number;
          roll_number?: string | null;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          student_id?: string | null;
          student_payload?: NonNullable<Json>;
          updated_at?: string;
          updated_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_admission_drafts_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_completed_agreement";
            columns: ["institute_id", "completed_fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_completed_by";
            columns: ["institute_id", "completed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_completed_enrollment";
            columns: ["institute_id", "completed_enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_completed_student";
            columns: ["institute_id", "completed_student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_discarded_by";
            columns: ["institute_id", "discarded_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_session";
            columns: ["institute_id", "session_id"];
            isOneToOne: false;
            referencedRelation: "academic_sessions";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_admission_drafts_updated_by";
            columns: ["institute_id", "updated_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_consent_events: {
        Row: {
          action: string;
          actor_member_id: string;
          category: string;
          channel: string;
          created_at: string;
          destination_hash: string;
          effective_at: string;
          evidence_document_id: string | null;
          guardian_key: string | null;
          guardian_slot: number | null;
          id: string;
          institute_id: string;
          member_id: string | null;
          source: string;
          student_id: string | null;
          subject_type: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_member_id: string;
          category: string;
          channel: string;
          created_at?: string;
          destination_hash: string;
          effective_at?: string;
          evidence_document_id?: string | null;
          guardian_key?: string | null;
          guardian_slot?: number | null;
          id?: string;
          institute_id: string;
          member_id?: string | null;
          source: string;
          student_id?: string | null;
          subject_type: string;
        };
        Update: {
          action?: string;
          actor_member_id?: string;
          category?: string;
          channel?: string;
          created_at?: string;
          destination_hash?: string;
          effective_at?: string;
          evidence_document_id?: string | null;
          guardian_key?: string | null;
          guardian_slot?: number | null;
          id?: string;
          institute_id?: string;
          member_id?: string | null;
          source?: string;
          student_id?: string | null;
          subject_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_consent_events_institute_id_actor_member_id_fkey";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "communication_consent_events_institute_id_evidence_documen_fkey";
            columns: ["institute_id", "evidence_document_id"];
            isOneToOne: false;
            referencedRelation: "student_documents";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "communication_consent_events_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_consent_events_institute_id_member_id_fkey";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "communication_consent_events_institute_id_student_id_fkey";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_credit_ledger: {
        Row: {
          actor_member_id: string | null;
          actor_platform_auth_id: string | null;
          amount_micro_paise: number;
          available_balance_delta_micro_paise: number;
          created_at: string;
          credit_purchase_id: string | null;
          currency: string;
          delivery_id: string | null;
          evidence_reference: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_test: boolean;
          reason: string;
          related_entry_id: string | null;
          request_id: string | null;
          reservation_id: string | null;
          reserved_balance_delta_micro_paise: number;
          transaction_type: string;
        };
        ComputedFields: never;
        Insert: {
          actor_member_id?: string | null;
          actor_platform_auth_id?: string | null;
          amount_micro_paise: number;
          available_balance_delta_micro_paise: number;
          created_at?: string;
          credit_purchase_id?: string | null;
          currency?: string;
          delivery_id?: string | null;
          evidence_reference?: string | null;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          is_test?: boolean;
          reason: string;
          related_entry_id?: string | null;
          request_id?: string | null;
          reservation_id?: string | null;
          reserved_balance_delta_micro_paise: number;
          transaction_type: string;
        };
        Update: {
          actor_member_id?: string | null;
          actor_platform_auth_id?: string | null;
          amount_micro_paise?: number;
          available_balance_delta_micro_paise?: number;
          created_at?: string;
          credit_purchase_id?: string | null;
          currency?: string;
          delivery_id?: string | null;
          evidence_reference?: string | null;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          is_test?: boolean;
          reason?: string;
          related_entry_id?: string | null;
          request_id?: string | null;
          reservation_id?: string | null;
          reserved_balance_delta_micro_paise?: number;
          transaction_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_credit_ledger_actor_platform_auth_id_fkey";
            columns: ["actor_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_credit_ledger_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_communication_credit_ledger_delivery";
            columns: ["institute_id", "delivery_id"];
            isOneToOne: false;
            referencedRelation: "institute_notification_deliveries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_credit_ledger_purchase";
            columns: ["institute_id", "credit_purchase_id"];
            isOneToOne: false;
            referencedRelation: "communication_credit_purchases";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_credit_ledger_related";
            columns: ["institute_id", "related_entry_id"];
            isOneToOne: false;
            referencedRelation: "communication_credit_ledger";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_credit_ledger_request";
            columns: ["institute_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_credit_ledger_reservation";
            columns: ["institute_id", "reservation_id"];
            isOneToOne: false;
            referencedRelation: "communication_usage_reservations";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_credit_payment_events: {
        Row: {
          event_type: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_event_id: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          institute_id: string | null;
          processed_at: string | null;
          processing_error: string | null;
          purchase_id: string | null;
          received_at: string;
          safe_evidence: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          event_type: string;
          gateway?: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_event_id: string;
          gateway_order_id?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          institute_id?: string | null;
          processed_at?: string | null;
          processing_error?: string | null;
          purchase_id?: string | null;
          received_at?: string;
          safe_evidence: NonNullable<Json>;
        };
        Update: {
          event_type?: string;
          gateway?: string;
          gateway_account_scope?: string;
          gateway_environment?: string;
          gateway_event_id?: string;
          gateway_order_id?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          institute_id?: string | null;
          processed_at?: string | null;
          processing_error?: string | null;
          purchase_id?: string | null;
          received_at?: string;
          safe_evidence?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "fk_communication_credit_payment_event_purchase";
            columns: ["institute_id", "purchase_id"];
            isOneToOne: false;
            referencedRelation: "communication_credit_purchases";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_credit_purchases: {
        Row: {
          created_at: string;
          credit_funded_at: string | null;
          currency: string;
          fee_micro_paise: number;
          fee_paise: number;
          funding_status: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status: string;
          payment_verified_at: string | null;
          provider_order_created_at: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status: string;
          reconciliation_attempt_count: number;
          reconciliation_reason: string | null;
          refund_dispute_evidence: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise: number;
          tax_paise: number;
          updated_at: string;
          verification_metadata: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          credit_funded_at?: string | null;
          currency?: string;
          fee_micro_paise?: number;
          fee_paise?: number;
          funding_status?: string;
          gateway?: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id?: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status?: string;
          payment_verified_at?: string | null;
          provider_order_created_at?: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status?: string;
          reconciliation_attempt_count?: number;
          reconciliation_reason?: string | null;
          refund_dispute_evidence?: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise?: number;
          tax_paise?: number;
          updated_at?: string;
          verification_metadata?: NonNullable<Json>;
        };
        Update: {
          created_at?: string;
          credit_funded_at?: string | null;
          currency?: string;
          fee_micro_paise?: number;
          fee_paise?: number;
          funding_status?: string;
          gateway?: string;
          gateway_account_scope?: string;
          gateway_environment?: string;
          gateway_order_id?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          idempotency_key?: string;
          initiated_by_member_id?: string;
          institute_id?: string;
          ledger_entry_id?: string | null;
          payable_micro_paise?: number;
          payable_paise?: number;
          payment_status?: string;
          payment_verified_at?: string | null;
          provider_order_created_at?: string | null;
          provider_receipt?: string;
          purchase_reference?: string;
          purchase_status?: string;
          reconciliation_attempt_count?: number;
          reconciliation_reason?: string | null;
          refund_dispute_evidence?: NonNullable<Json>;
          request_fingerprint?: string;
          requested_credit_micro_paise?: number;
          requested_credit_paise?: number;
          tax_micro_paise?: number;
          tax_paise?: number;
          updated_at?: string;
          verification_metadata?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "communication_credit_purchases_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_communication_credit_purchase_ledger";
            columns: ["institute_id", "ledger_entry_id"];
            isOneToOne: false;
            referencedRelation: "communication_credit_ledger";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_credit_purchase_member";
            columns: ["institute_id", "initiated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_delivery_attempts: {
        Row: {
          attempt_number: number;
          completed_at: string | null;
          created_at: string;
          delivery_id: string;
          error_code: string | null;
          error_message: string | null;
          fencing_token: number;
          id: string;
          institute_id: string;
          is_simulated: boolean;
          next_retry_at: string | null;
          provider: string;
          provider_config_id: string | null;
          provider_message_id: string | null;
          request_correlation_id: string;
          retryable: boolean | null;
          safe_response_meta: NonNullable<Json>;
          started_at: string;
          status: string;
          uncertain: boolean;
          worker_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_number: number;
          completed_at?: string | null;
          created_at?: string;
          delivery_id: string;
          error_code?: string | null;
          error_message?: string | null;
          fencing_token: number;
          id?: string;
          institute_id: string;
          is_simulated?: boolean;
          next_retry_at?: string | null;
          provider: string;
          provider_config_id?: string | null;
          provider_message_id?: string | null;
          request_correlation_id: string;
          retryable?: boolean | null;
          safe_response_meta?: NonNullable<Json>;
          started_at?: string;
          status?: string;
          uncertain?: boolean;
          worker_id: string;
        };
        Update: {
          attempt_number?: number;
          completed_at?: string | null;
          created_at?: string;
          delivery_id?: string;
          error_code?: string | null;
          error_message?: string | null;
          fencing_token?: number;
          id?: string;
          institute_id?: string;
          is_simulated?: boolean;
          next_retry_at?: string | null;
          provider?: string;
          provider_config_id?: string | null;
          provider_message_id?: string | null;
          request_correlation_id?: string;
          retryable?: boolean | null;
          safe_response_meta?: NonNullable<Json>;
          started_at?: string;
          status?: string;
          uncertain?: boolean;
          worker_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_delivery_attempts_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_delivery_attempts_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_delivery_attempts_delivery";
            columns: ["institute_id", "delivery_id"];
            isOneToOne: false;
            referencedRelation: "institute_notification_deliveries";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_prices: {
        Row: {
          billable_unit: string;
          category: string;
          channel: string;
          created_at: string;
          created_by_platform_auth_id: string;
          currency: string;
          destination_scope: string;
          effective_from: string;
          effective_to: string | null;
          id: string;
          provider: string;
          provider_cost_currency: string | null;
          provider_cost_micro_units: number | null;
          provider_ownership_model: string;
          retired_at: string | null;
          retired_by_platform_auth_id: string | null;
          retirement_reason: string | null;
          selling_price_micro_paise: number | null;
          status: string;
          updated_at: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          billable_unit: string;
          category?: string;
          channel: string;
          created_at?: string;
          created_by_platform_auth_id: string;
          currency?: string;
          destination_scope?: string;
          effective_from: string;
          effective_to?: string | null;
          id?: string;
          provider: string;
          provider_cost_currency?: string | null;
          provider_cost_micro_units?: number | null;
          provider_ownership_model: string;
          retired_at?: string | null;
          retired_by_platform_auth_id?: string | null;
          retirement_reason?: string | null;
          selling_price_micro_paise?: number | null;
          status?: string;
          updated_at?: string;
          version: number;
        };
        Update: {
          billable_unit?: string;
          category?: string;
          channel?: string;
          created_at?: string;
          created_by_platform_auth_id?: string;
          currency?: string;
          destination_scope?: string;
          effective_from?: string;
          effective_to?: string | null;
          id?: string;
          provider?: string;
          provider_cost_currency?: string | null;
          provider_cost_micro_units?: number | null;
          provider_ownership_model?: string;
          retired_at?: string | null;
          retired_by_platform_auth_id?: string | null;
          retirement_reason?: string | null;
          selling_price_micro_paise?: number | null;
          status?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "communication_prices_created_by_platform_auth_id_fkey";
            columns: ["created_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_prices_retired_by_platform_auth_id_fkey";
            columns: ["retired_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_provider_configs: {
        Row: {
          account_label: string;
          channel: string;
          config: NonNullable<Json>;
          created_at: string;
          created_by_member_id: string | null;
          created_by_platform_auth_id: string | null;
          credential_envelope: Json | null;
          credentials_configured: boolean;
          credentials_updated_at: string | null;
          encryption_key_version: string | null;
          id: string;
          institute_id: string | null;
          is_simulated: boolean;
          last_error_code: string | null;
          ownership_model: string;
          provider: string;
          provider_account_id: string;
          status: string;
          updated_at: string;
          updated_by_member_id: string | null;
          updated_by_platform_auth_id: string | null;
          validated_at: string | null;
          verification_mode: string | null;
          verified_at: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          account_label: string;
          channel: string;
          config?: NonNullable<Json>;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          credential_envelope?: Json | null;
          credentials_configured?: boolean;
          credentials_updated_at?: string | null;
          encryption_key_version?: string | null;
          id?: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          last_error_code?: string | null;
          ownership_model: string;
          provider: string;
          provider_account_id: string;
          status?: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          validated_at?: string | null;
          verification_mode?: string | null;
          verified_at?: string | null;
          version?: number;
        };
        Update: {
          account_label?: string;
          channel?: string;
          config?: NonNullable<Json>;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          credential_envelope?: Json | null;
          credentials_configured?: boolean;
          credentials_updated_at?: string | null;
          encryption_key_version?: string | null;
          id?: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          last_error_code?: string | null;
          ownership_model?: string;
          provider?: string;
          provider_account_id?: string;
          status?: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          validated_at?: string | null;
          verification_mode?: string | null;
          verified_at?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "communication_provider_configs_created_by_platform_auth_id_fkey";
            columns: ["created_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_provider_configs_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_provider_configs_updated_by_platform_auth_id_fkey";
            columns: ["updated_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_comm_provider_configs_created_member";
            columns: ["institute_id", "created_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_provider_configs_updated_member";
            columns: ["institute_id", "updated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_provider_events: {
        Row: {
          attempt_id: string | null;
          billing_evidence: NonNullable<Json>;
          channel: string;
          created_at: string;
          delivery_id: string | null;
          event_key: string;
          event_type: string;
          id: string;
          institute_id: string | null;
          is_verified: boolean;
          last_error_code: string | null;
          last_reconciliation_reason: string | null;
          last_reconciliation_requested_at: string | null;
          last_reconciliation_requested_by_member_id: string | null;
          next_processing_at: string;
          normalized_status: string;
          occurred_at: string | null;
          payload_hash: string;
          processed_at: string | null;
          processing_attempt_count: number;
          processing_status: string;
          provider: string;
          provider_account_ref: string | null;
          provider_config_id: string;
          provider_event_id: string | null;
          provider_message_id: string | null;
          provider_request_id: string | null;
          provider_sender_ref: string | null;
          received_at: string;
          recipient_alt_hash: string | null;
          recipient_hash: string | null;
          safe_payload: NonNullable<Json>;
          updated_at: string;
          verification_method: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_id?: string | null;
          billing_evidence?: NonNullable<Json>;
          channel: string;
          created_at?: string;
          delivery_id?: string | null;
          event_key: string;
          event_type: string;
          id?: string;
          institute_id?: string | null;
          is_verified?: boolean;
          last_error_code?: string | null;
          last_reconciliation_reason?: string | null;
          last_reconciliation_requested_at?: string | null;
          last_reconciliation_requested_by_member_id?: string | null;
          next_processing_at?: string;
          normalized_status: string;
          occurred_at?: string | null;
          payload_hash: string;
          processed_at?: string | null;
          processing_attempt_count?: number;
          processing_status?: string;
          provider: string;
          provider_account_ref?: string | null;
          provider_config_id: string;
          provider_event_id?: string | null;
          provider_message_id?: string | null;
          provider_request_id?: string | null;
          provider_sender_ref?: string | null;
          received_at?: string;
          recipient_alt_hash?: string | null;
          recipient_hash?: string | null;
          safe_payload?: NonNullable<Json>;
          updated_at?: string;
          verification_method: string;
        };
        Update: {
          attempt_id?: string | null;
          billing_evidence?: NonNullable<Json>;
          channel?: string;
          created_at?: string;
          delivery_id?: string | null;
          event_key?: string;
          event_type?: string;
          id?: string;
          institute_id?: string | null;
          is_verified?: boolean;
          last_error_code?: string | null;
          last_reconciliation_reason?: string | null;
          last_reconciliation_requested_at?: string | null;
          last_reconciliation_requested_by_member_id?: string | null;
          next_processing_at?: string;
          normalized_status?: string;
          occurred_at?: string | null;
          payload_hash?: string;
          processed_at?: string | null;
          processing_attempt_count?: number;
          processing_status?: string;
          provider?: string;
          provider_account_ref?: string | null;
          provider_config_id?: string;
          provider_event_id?: string | null;
          provider_message_id?: string | null;
          provider_request_id?: string | null;
          provider_sender_ref?: string | null;
          received_at?: string;
          recipient_alt_hash?: string | null;
          recipient_hash?: string | null;
          safe_payload?: NonNullable<Json>;
          updated_at?: string;
          verification_method?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_provider_events_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_provider_events_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_communication_provider_events_attempt";
            columns: ["institute_id", "attempt_id"];
            isOneToOne: false;
            referencedRelation: "communication_delivery_attempts";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_provider_events_delivery";
            columns: ["institute_id", "delivery_id"];
            isOneToOne: false;
            referencedRelation: "institute_notification_deliveries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_provider_events_reconciliation_actor";
            columns: ["institute_id", "last_reconciliation_requested_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_reminder_occurrences: {
        Row: {
          created_at: string;
          deadline_revision: string;
          deferred_until: string | null;
          id: string;
          institute_id: string;
          interval_key: string;
          occurrence_key: string;
          reason_code: string | null;
          reminder_category: string;
          request_id: string | null;
          resource_id: string;
          resource_type: string;
          scheduled_for: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          deadline_revision: string;
          deferred_until?: string | null;
          id?: string;
          institute_id: string;
          interval_key: string;
          occurrence_key: string;
          reason_code?: string | null;
          reminder_category: string;
          request_id?: string | null;
          resource_id: string;
          resource_type: string;
          scheduled_for: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          deadline_revision?: string;
          deferred_until?: string | null;
          id?: string;
          institute_id?: string;
          interval_key?: string;
          occurrence_key?: string;
          reason_code?: string | null;
          reminder_category?: string;
          request_id?: string | null;
          resource_id?: string;
          resource_type?: string;
          scheduled_for?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_reminder_occurrences_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_reminder_occurrences_request";
            columns: ["institute_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_request_recipients: {
        Row: {
          channel_summary: NonNullable<Json>;
          created_at: string;
          destination_hash: string | null;
          destination_masked: string | null;
          eligibility_reason: string;
          eligibility_status: string;
          enquiry_id: string | null;
          guardian_slot: number | null;
          id: string;
          in_app_eligible: boolean;
          institute_id: string;
          member_id: string | null;
          notification_id: string | null;
          processed_at: string | null;
          processing_reason: string | null;
          processing_status: string;
          recipient_type: string;
          rendered_message: string | null;
          rendered_title: string | null;
          request_id: string;
          student_id: string | null;
          template_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          channel_summary?: NonNullable<Json>;
          created_at?: string;
          destination_hash?: string | null;
          destination_masked?: string | null;
          eligibility_reason: string;
          eligibility_status: string;
          enquiry_id?: string | null;
          guardian_slot?: number | null;
          id?: string;
          in_app_eligible?: boolean;
          institute_id: string;
          member_id?: string | null;
          notification_id?: string | null;
          processed_at?: string | null;
          processing_reason?: string | null;
          processing_status?: string;
          recipient_type: string;
          rendered_message?: string | null;
          rendered_title?: string | null;
          request_id: string;
          student_id?: string | null;
          template_id?: string | null;
        };
        Update: {
          channel_summary?: NonNullable<Json>;
          created_at?: string;
          destination_hash?: string | null;
          destination_masked?: string | null;
          eligibility_reason?: string;
          eligibility_status?: string;
          enquiry_id?: string | null;
          guardian_slot?: number | null;
          id?: string;
          in_app_eligible?: boolean;
          institute_id?: string;
          member_id?: string | null;
          notification_id?: string | null;
          processed_at?: string | null;
          processing_reason?: string | null;
          processing_status?: string;
          recipient_type?: string;
          rendered_message?: string | null;
          rendered_title?: string | null;
          request_id?: string;
          student_id?: string | null;
          template_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "communication_request_recipients_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_request_recipients_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "institute_notifications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_request_recipients_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "communication_templates";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_comm_request_recipients_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_request_recipients_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_request_recipients_request";
            columns: ["institute_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_request_recipients_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_requests: {
        Row: {
          announcement_id: string | null;
          attachments: NonNullable<Json>;
          audience_criteria: NonNullable<Json>;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cancelled_by_member_id: string | null;
          category: string;
          channels: NonNullable<Json>;
          composition_mode: string;
          content: string;
          created_at: string;
          created_by_member_id: string | null;
          deferred_count: number;
          deferred_until: string | null;
          eligible_in_app_count: number;
          executed_at: string | null;
          execution_fencing_token: number;
          execution_locked_by: string | null;
          execution_locked_until: string | null;
          external_simulation_only: boolean;
          failed_count: number;
          guardian_count: number;
          id: string;
          idempotency_key: string;
          institute_id: string;
          invalid_count: number;
          member_count: number;
          processed_count: number;
          provider_summary: NonNullable<Json>;
          published_at: string | null;
          recipient_count: number;
          request_hash: string | null;
          request_type: string;
          schedule_revision: number;
          scheduled_at: string | null;
          status: string;
          student_count: number;
          subject: string | null;
          submitted_at: string | null;
          suppressed_count: number;
          template_id: string | null;
          template_key: string | null;
          template_language: string | null;
          template_version: number | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          announcement_id?: string | null;
          attachments?: NonNullable<Json>;
          audience_criteria?: NonNullable<Json>;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by_member_id?: string | null;
          category?: string;
          channels: NonNullable<Json>;
          composition_mode?: string;
          content: string;
          created_at?: string;
          created_by_member_id?: string | null;
          deferred_count?: number;
          deferred_until?: string | null;
          eligible_in_app_count?: number;
          executed_at?: string | null;
          execution_fencing_token?: number;
          execution_locked_by?: string | null;
          execution_locked_until?: string | null;
          external_simulation_only?: boolean;
          failed_count?: number;
          guardian_count?: number;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          invalid_count?: number;
          member_count?: number;
          processed_count?: number;
          provider_summary?: NonNullable<Json>;
          published_at?: string | null;
          recipient_count?: number;
          request_hash?: string | null;
          request_type: string;
          schedule_revision?: number;
          scheduled_at?: string | null;
          status?: string;
          student_count?: number;
          subject?: string | null;
          submitted_at?: string | null;
          suppressed_count?: number;
          template_id?: string | null;
          template_key?: string | null;
          template_language?: string | null;
          template_version?: number | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          announcement_id?: string | null;
          attachments?: NonNullable<Json>;
          audience_criteria?: NonNullable<Json>;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by_member_id?: string | null;
          category?: string;
          channels?: NonNullable<Json>;
          composition_mode?: string;
          content?: string;
          created_at?: string;
          created_by_member_id?: string | null;
          deferred_count?: number;
          deferred_until?: string | null;
          eligible_in_app_count?: number;
          executed_at?: string | null;
          execution_fencing_token?: number;
          execution_locked_by?: string | null;
          execution_locked_until?: string | null;
          external_simulation_only?: boolean;
          failed_count?: number;
          guardian_count?: number;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          invalid_count?: number;
          member_count?: number;
          processed_count?: number;
          provider_summary?: NonNullable<Json>;
          published_at?: string | null;
          recipient_count?: number;
          request_hash?: string | null;
          request_type?: string;
          schedule_revision?: number;
          scheduled_at?: string | null;
          status?: string;
          student_count?: number;
          subject?: string | null;
          submitted_at?: string | null;
          suppressed_count?: number;
          template_id?: string | null;
          template_key?: string | null;
          template_language?: string | null;
          template_version?: number | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_requests_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_requests_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "communication_templates";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_communication_requests_actor";
            columns: ["institute_id", "created_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_requests_announcement";
            columns: ["institute_id", "announcement_id"];
            isOneToOne: false;
            referencedRelation: "institute_announcements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_requests_cancelled_by";
            columns: ["institute_id", "cancelled_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_sender_assignments: {
        Row: {
          assigned_at: string;
          assigned_by_platform_auth_id: string;
          institute_id: string;
          sender_identity_id: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_at?: string;
          assigned_by_platform_auth_id: string;
          institute_id: string;
          sender_identity_id: string;
        };
        Update: {
          assigned_at?: string;
          assigned_by_platform_auth_id?: string;
          institute_id?: string;
          sender_identity_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_sender_assignme_assigned_by_platform_auth_id_fkey";
            columns: ["assigned_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_assignments_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_assignments_sender_identity_id_fkey";
            columns: ["sender_identity_id"];
            isOneToOne: false;
            referencedRelation: "communication_sender_identities";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_sender_defaults: {
        Row: {
          channel: string;
          institute_id: string;
          provider_config_id: string;
          sender_identity_id: string;
          updated_at: string;
          updated_by_member_id: string;
        };
        ComputedFields: never;
        Insert: {
          channel: string;
          institute_id: string;
          provider_config_id: string;
          sender_identity_id: string;
          updated_at?: string;
          updated_by_member_id: string;
        };
        Update: {
          channel?: string;
          institute_id?: string;
          provider_config_id?: string;
          sender_identity_id?: string;
          updated_at?: string;
          updated_by_member_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_sender_defaults_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_defaults_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_defaults_sender_identity_id_fkey";
            columns: ["sender_identity_id"];
            isOneToOne: false;
            referencedRelation: "communication_sender_identities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_sender_defaults_updated_member";
            columns: ["institute_id", "updated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_sender_identities: {
        Row: {
          activation_status: string;
          channel: string;
          created_at: string;
          created_by_member_id: string | null;
          created_by_platform_auth_id: string | null;
          display_name: string;
          failure_reason: string | null;
          id: string;
          identity_type: string;
          institute_id: string | null;
          is_simulated: boolean;
          metadata: NonNullable<Json>;
          ownership_model: string;
          provider: string;
          provider_config_id: string;
          provider_identity_ref: string | null;
          reply_to_email: string | null;
          sender_value: string;
          updated_at: string;
          updated_by_member_id: string | null;
          updated_by_platform_auth_id: string | null;
          verification_mode: string | null;
          verification_status: string;
          verified_at: string | null;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          activation_status?: string;
          channel: string;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          display_name: string;
          failure_reason?: string | null;
          id?: string;
          identity_type: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          metadata?: NonNullable<Json>;
          ownership_model: string;
          provider: string;
          provider_config_id: string;
          provider_identity_ref?: string | null;
          reply_to_email?: string | null;
          sender_value: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          verification_mode?: string | null;
          verification_status?: string;
          verified_at?: string | null;
          version?: number;
        };
        Update: {
          activation_status?: string;
          channel?: string;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          display_name?: string;
          failure_reason?: string | null;
          id?: string;
          identity_type?: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          metadata?: NonNullable<Json>;
          ownership_model?: string;
          provider?: string;
          provider_config_id?: string;
          provider_identity_ref?: string | null;
          reply_to_email?: string | null;
          sender_value?: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          verification_mode?: string | null;
          verification_status?: string;
          verified_at?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "communication_sender_identitie_created_by_platform_auth_id_fkey";
            columns: ["created_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_identitie_updated_by_platform_auth_id_fkey";
            columns: ["updated_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_identities_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_sender_identities_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_sender_identities_created_member";
            columns: ["institute_id", "created_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_sender_identities_updated_member";
            columns: ["institute_id", "updated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_settings: {
        Row: {
          low_credit_threshold_micro_paise: number | null;
          categories: NonNullable<Json>;
          category_channels: NonNullable<Json>;
          channels: NonNullable<Json>;
          created_at: string;
          email_provider_config_id: string | null;
          events: NonNullable<Json>;
          guardians: NonNullable<Json>;
          institute_id: string;
          quiet_hours: NonNullable<Json>;
          reminders: NonNullable<Json>;
          sms_provider_config_id: string | null;
          updated_at: string;
          updated_by_member_id: string;
          version: number;
          whatsapp_provider_config_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          low_credit_threshold_micro_paise?: number | null;
          categories: NonNullable<Json>;
          category_channels?: NonNullable<Json>;
          channels: NonNullable<Json>;
          created_at?: string;
          email_provider_config_id?: string | null;
          events: NonNullable<Json>;
          guardians: NonNullable<Json>;
          institute_id: string;
          quiet_hours: NonNullable<Json>;
          reminders: NonNullable<Json>;
          sms_provider_config_id?: string | null;
          updated_at?: string;
          updated_by_member_id: string;
          version: number;
          whatsapp_provider_config_id?: string | null;
        };
        Update: {
          low_credit_threshold_micro_paise?: number | null;
          categories?: NonNullable<Json>;
          category_channels?: NonNullable<Json>;
          channels?: NonNullable<Json>;
          created_at?: string;
          email_provider_config_id?: string | null;
          events?: NonNullable<Json>;
          guardians?: NonNullable<Json>;
          institute_id?: string;
          quiet_hours?: NonNullable<Json>;
          reminders?: NonNullable<Json>;
          sms_provider_config_id?: string | null;
          updated_at?: string;
          updated_by_member_id?: string;
          version?: number;
          whatsapp_provider_config_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "communication_settings_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: true;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_settings_institute_id_updated_by_member_id_fkey";
            columns: ["institute_id", "updated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_settings_email_provider";
            columns: ["email_provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_comm_settings_sms_provider";
            columns: ["sms_provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_comm_settings_whatsapp_provider";
            columns: ["whatsapp_provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_template_approvals: {
        Row: {
          approval_mode: string | null;
          approval_status: string;
          channel: string;
          created_at: string;
          decided_at: string | null;
          id: string;
          institute_id: string | null;
          is_simulated: boolean;
          language: string;
          metadata: NonNullable<Json>;
          ownership_model: string;
          provider: string;
          provider_config_id: string;
          provider_template_category: string | null;
          provider_template_ref: string | null;
          rejection_reason: string | null;
          sender_identity_id: string | null;
          submitted_at: string | null;
          template_id: string;
          updated_at: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          approval_mode?: string | null;
          approval_status?: string;
          channel: string;
          created_at?: string;
          decided_at?: string | null;
          id?: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          language: string;
          metadata?: NonNullable<Json>;
          ownership_model: string;
          provider: string;
          provider_config_id: string;
          provider_template_category?: string | null;
          provider_template_ref?: string | null;
          rejection_reason?: string | null;
          sender_identity_id?: string | null;
          submitted_at?: string | null;
          template_id: string;
          updated_at?: string;
          version?: number;
        };
        Update: {
          approval_mode?: string | null;
          approval_status?: string;
          channel?: string;
          created_at?: string;
          decided_at?: string | null;
          id?: string;
          institute_id?: string | null;
          is_simulated?: boolean;
          language?: string;
          metadata?: NonNullable<Json>;
          ownership_model?: string;
          provider?: string;
          provider_config_id?: string;
          provider_template_category?: string | null;
          provider_template_ref?: string | null;
          rejection_reason?: string | null;
          sender_identity_id?: string | null;
          submitted_at?: string | null;
          template_id?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "communication_template_approvals_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_template_approvals_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_template_approvals_sender_identity_id_fkey";
            columns: ["sender_identity_id"];
            isOneToOne: false;
            referencedRelation: "communication_sender_identities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_template_approvals_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "communication_templates";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_templates: {
        Row: {
          activated_at: string | null;
          allow_customization: boolean;
          archived_at: string | null;
          category: string;
          channel: string;
          content: NonNullable<Json>;
          created_at: string;
          created_by_member_id: string | null;
          created_by_platform_auth_id: string | null;
          event_type: string | null;
          id: string;
          institute_id: string | null;
          language: string;
          mandatory_variables: NonNullable<Json>;
          name: string;
          ownership_model: string;
          revision: number;
          status: string;
          subject: string | null;
          system_template_id: string | null;
          template_key: string;
          updated_at: string;
          updated_by_member_id: string | null;
          updated_by_platform_auth_id: string | null;
          variable_schema: NonNullable<Json>;
          version_number: number;
        };
        ComputedFields: never;
        Insert: {
          activated_at?: string | null;
          allow_customization?: boolean;
          archived_at?: string | null;
          category: string;
          channel: string;
          content: NonNullable<Json>;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          event_type?: string | null;
          id?: string;
          institute_id?: string | null;
          language?: string;
          mandatory_variables?: NonNullable<Json>;
          name: string;
          ownership_model: string;
          revision?: number;
          status?: string;
          subject?: string | null;
          system_template_id?: string | null;
          template_key: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          variable_schema?: NonNullable<Json>;
          version_number?: number;
        };
        Update: {
          activated_at?: string | null;
          allow_customization?: boolean;
          archived_at?: string | null;
          category?: string;
          channel?: string;
          content?: NonNullable<Json>;
          created_at?: string;
          created_by_member_id?: string | null;
          created_by_platform_auth_id?: string | null;
          event_type?: string | null;
          id?: string;
          institute_id?: string | null;
          language?: string;
          mandatory_variables?: NonNullable<Json>;
          name?: string;
          ownership_model?: string;
          revision?: number;
          status?: string;
          subject?: string | null;
          system_template_id?: string | null;
          template_key?: string;
          updated_at?: string;
          updated_by_member_id?: string | null;
          updated_by_platform_auth_id?: string | null;
          variable_schema?: NonNullable<Json>;
          version_number?: number;
        };
        Relationships: [
          {
            foreignKeyName: "communication_templates_created_by_platform_auth_id_fkey";
            columns: ["created_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_templates_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_templates_system_template_id_fkey";
            columns: ["system_template_id"];
            isOneToOne: false;
            referencedRelation: "communication_templates";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_templates_updated_by_platform_auth_id_fkey";
            columns: ["updated_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_comm_templates_created_member";
            columns: ["institute_id", "created_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_comm_templates_updated_member";
            columns: ["institute_id", "updated_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      communication_usage_periods: {
        Row: {
          adjustment_metadata: NonNullable<Json>;
          channel: string;
          consumed_units: number;
          created_at: string;
          id: string;
          included_allowance_limit: number | null;
          institute_id: string;
          is_test: boolean;
          period_end: string;
          period_start: string;
          plan_version_id: string | null;
          reserved_units: number;
          subscription_id: string | null;
          timezone_snapshot: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          adjustment_metadata?: NonNullable<Json>;
          channel: string;
          consumed_units?: number;
          created_at?: string;
          id?: string;
          included_allowance_limit?: number | null;
          institute_id: string;
          is_test?: boolean;
          period_end: string;
          period_start: string;
          plan_version_id?: string | null;
          reserved_units?: number;
          subscription_id?: string | null;
          timezone_snapshot: string;
          updated_at?: string;
        };
        Update: {
          adjustment_metadata?: NonNullable<Json>;
          channel?: string;
          consumed_units?: number;
          created_at?: string;
          id?: string;
          included_allowance_limit?: number | null;
          institute_id?: string;
          is_test?: boolean;
          period_end?: string;
          period_start?: string;
          plan_version_id?: string | null;
          reserved_units?: number;
          subscription_id?: string | null;
          timezone_snapshot?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_usage_periods_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_usage_periods_plan_version_id_fkey";
            columns: ["plan_version_id"];
            isOneToOne: false;
            referencedRelation: "platform_plan_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_usage_periods_subscription_id_fkey";
            columns: ["subscription_id"];
            isOneToOne: false;
            referencedRelation: "platform_subscriptions";
            referencedColumns: ["id"];
          },
        ];
      };
      communication_usage_reservations: {
        Row: {
          billable_unit: string;
          channel: string;
          created_at: string;
          currency: string;
          delivery_id: string;
          estimated_units: number;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_test: boolean;
          outcome_evidence_reference: string | null;
          price_id: string;
          price_micro_paise: number;
          price_version: number;
          pricing_resolved_at: string;
          released_allowance_units: number;
          released_at: string | null;
          released_credit_micro_paise: number;
          request_id: string;
          reserved_allowance_units: number;
          reserved_at: string;
          reserved_credit_micro_paise: number;
          settled_allowance_units: number | null;
          settled_at: string | null;
          settled_credit_micro_paise: number | null;
          settled_units: number | null;
          status: string;
          updated_at: string;
          usage_period_id: string;
        };
        ComputedFields: never;
        Insert: {
          billable_unit: string;
          channel: string;
          created_at?: string;
          currency?: string;
          delivery_id: string;
          estimated_units: number;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          is_test?: boolean;
          outcome_evidence_reference?: string | null;
          price_id: string;
          price_micro_paise: number;
          price_version?: number;
          pricing_resolved_at: string;
          released_allowance_units?: number;
          released_at?: string | null;
          released_credit_micro_paise?: number;
          request_id: string;
          reserved_allowance_units?: number;
          reserved_at?: string;
          reserved_credit_micro_paise?: number;
          settled_allowance_units?: number | null;
          settled_at?: string | null;
          settled_credit_micro_paise?: number | null;
          settled_units?: number | null;
          status?: string;
          updated_at?: string;
          usage_period_id: string;
        };
        Update: {
          billable_unit?: string;
          channel?: string;
          created_at?: string;
          currency?: string;
          delivery_id?: string;
          estimated_units?: number;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          is_test?: boolean;
          outcome_evidence_reference?: string | null;
          price_id?: string;
          price_micro_paise?: number;
          price_version?: number;
          pricing_resolved_at?: string;
          released_allowance_units?: number;
          released_at?: string | null;
          released_credit_micro_paise?: number;
          request_id?: string;
          reserved_allowance_units?: number;
          reserved_at?: string;
          reserved_credit_micro_paise?: number;
          settled_allowance_units?: number | null;
          settled_at?: string | null;
          settled_credit_micro_paise?: number | null;
          settled_units?: number | null;
          status?: string;
          updated_at?: string;
          usage_period_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "communication_usage_reservations_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "communication_usage_reservations_price_id_fkey";
            columns: ["price_id"];
            isOneToOne: false;
            referencedRelation: "communication_prices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_communication_usage_reservation_delivery";
            columns: ["institute_id", "delivery_id"];
            isOneToOne: true;
            referencedRelation: "institute_notification_deliveries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_usage_reservation_period";
            columns: ["institute_id", "usage_period_id"];
            isOneToOne: false;
            referencedRelation: "communication_usage_periods";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_communication_usage_reservation_request";
            columns: ["institute_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_announcement_targets: {
        Row: {
          announcement_id: string;
          audience_type: string;
          batch_id: string | null;
          branch_id: string | null;
          course_id: string | null;
          created_at: string;
          id: string;
          institute_id: string;
          member_id: string | null;
          student_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          announcement_id: string;
          audience_type: string;
          batch_id?: string | null;
          branch_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          id?: string;
          institute_id: string;
          member_id?: string | null;
          student_id?: string | null;
        };
        Update: {
          announcement_id?: string;
          audience_type?: string;
          batch_id?: string | null;
          branch_id?: string | null;
          course_id?: string | null;
          created_at?: string;
          id?: string;
          institute_id?: string;
          member_id?: string | null;
          student_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_announcement_targets_announcement";
            columns: ["institute_id", "announcement_id"];
            isOneToOne: false;
            referencedRelation: "institute_announcements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_announcement_targets_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_announcement_targets_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_announcement_targets_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_announcement_targets_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_announcement_targets_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "institute_announcement_targets_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_announcements: {
        Row: {
          archived_at: string | null;
          archived_by: string | null;
          attachments: NonNullable<Json>;
          channels: NonNullable<Json>;
          content: string;
          corrected_from_announcement_id: string | null;
          created_at: string;
          created_by: string;
          execution_fencing_token: number;
          execution_locked_by: string | null;
          execution_locked_until: string | null;
          expires_at: string | null;
          id: string;
          institute_id: string;
          priority: string;
          publication_revision: number | null;
          published_at: string | null;
          published_by: string | null;
          recipient_categories: NonNullable<Json>;
          revision: number;
          scheduled_at: string | null;
          status: string;
          title: string;
          updated_at: string;
          updated_by: string;
          withdrawal_reason: string | null;
          withdrawn_at: string | null;
          withdrawn_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          archived_by?: string | null;
          attachments?: NonNullable<Json>;
          channels?: NonNullable<Json>;
          content: string;
          corrected_from_announcement_id?: string | null;
          created_at?: string;
          created_by: string;
          execution_fencing_token?: number;
          execution_locked_by?: string | null;
          execution_locked_until?: string | null;
          expires_at?: string | null;
          id?: string;
          institute_id: string;
          priority?: string;
          publication_revision?: number | null;
          published_at?: string | null;
          published_by?: string | null;
          recipient_categories?: NonNullable<Json>;
          revision?: number;
          scheduled_at?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
          updated_by: string;
          withdrawal_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Update: {
          archived_at?: string | null;
          archived_by?: string | null;
          attachments?: NonNullable<Json>;
          channels?: NonNullable<Json>;
          content?: string;
          corrected_from_announcement_id?: string | null;
          created_at?: string;
          created_by?: string;
          execution_fencing_token?: number;
          execution_locked_by?: string | null;
          execution_locked_until?: string | null;
          expires_at?: string | null;
          id?: string;
          institute_id?: string;
          priority?: string;
          publication_revision?: number | null;
          published_at?: string | null;
          published_by?: string | null;
          recipient_categories?: NonNullable<Json>;
          revision?: number;
          scheduled_at?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
          updated_by?: string;
          withdrawal_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_announcements_archived_by";
            columns: ["institute_id", "archived_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_announcements_corrected_from";
            columns: ["institute_id", "corrected_from_announcement_id"];
            isOneToOne: false;
            referencedRelation: "institute_announcements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_announcements_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_announcements_published_by";
            columns: ["institute_id", "published_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_announcements_updated_by";
            columns: ["institute_id", "updated_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_announcements_withdrawn_by";
            columns: ["institute_id", "withdrawn_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "institute_announcements_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_attendance_visit_events: {
        Row: {
          actor_member_id: string;
          after_state: NonNullable<Json>;
          before_state: NonNullable<Json>;
          created_at: string;
          event_type: string;
          id: string;
          institute_id: string;
          reason: string | null;
          visit_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_member_id: string;
          after_state?: NonNullable<Json>;
          before_state?: NonNullable<Json>;
          created_at?: string;
          event_type: string;
          id?: string;
          institute_id: string;
          reason?: string | null;
          visit_id: string;
        };
        Update: {
          actor_member_id?: string;
          after_state?: NonNullable<Json>;
          before_state?: NonNullable<Json>;
          created_at?: string;
          event_type?: string;
          id?: string;
          institute_id?: string;
          reason?: string | null;
          visit_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_attendance_visit_events_actor";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_attendance_visit_events_visit";
            columns: ["institute_id", "visit_id"];
            isOneToOne: false;
            referencedRelation: "institute_attendance_visits";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_attendance_visits: {
        Row: {
          attendance_date: string;
          branch_id: string;
          checked_in_at: string;
          checked_in_by: string;
          checked_out_at: string | null;
          checked_out_by: string | null;
          created_at: string;
          id: string;
          institute_id: string;
          source: string;
          status: string;
          student_id: string;
          updated_at: string;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          attendance_date: string;
          branch_id: string;
          checked_in_at?: string;
          checked_in_by: string;
          checked_out_at?: string | null;
          checked_out_by?: string | null;
          created_at?: string;
          id?: string;
          institute_id: string;
          source: string;
          status?: string;
          student_id: string;
          updated_at?: string;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Update: {
          attendance_date?: string;
          branch_id?: string;
          checked_in_at?: string;
          checked_in_by?: string;
          checked_out_at?: string | null;
          checked_out_by?: string | null;
          created_at?: string;
          id?: string;
          institute_id?: string;
          source?: string;
          status?: string;
          student_id?: string;
          updated_at?: string;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_attendance_visits_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_attendance_visits_checkin_actor";
            columns: ["institute_id", "checked_in_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_attendance_visits_checkout_actor";
            columns: ["institute_id", "checked_out_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_attendance_visits_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_attendance_visits_void_actor";
            columns: ["institute_id", "voided_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_auth: {
        Row: {
          activation_sent_at: string | null;
          activation_token_expires_at: string | null;
          activation_token_hash: string | null;
          activation_token_state: string;
          created_at: string;
          email: string | null;
          email_verified_at: string | null;
          id: string;
          last_login_at: string | null;
          password_hash: string | null;
          password_reset_requested_at: string | null;
          password_reset_token_expires_at: string | null;
          password_reset_token_hash: string | null;
          password_reset_token_state: string;
          phone: string | null;
          phone_verified_at: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          activation_sent_at?: string | null;
          activation_token_expires_at?: string | null;
          activation_token_hash?: string | null;
          activation_token_state?: string;
          created_at?: string;
          email?: string | null;
          email_verified_at?: string | null;
          id?: string;
          last_login_at?: string | null;
          password_hash?: string | null;
          password_reset_requested_at?: string | null;
          password_reset_token_expires_at?: string | null;
          password_reset_token_hash?: string | null;
          password_reset_token_state?: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          activation_sent_at?: string | null;
          activation_token_expires_at?: string | null;
          activation_token_hash?: string | null;
          activation_token_state?: string;
          created_at?: string;
          email?: string | null;
          email_verified_at?: string | null;
          id?: string;
          last_login_at?: string | null;
          password_hash?: string | null;
          password_reset_requested_at?: string | null;
          password_reset_token_expires_at?: string | null;
          password_reset_token_hash?: string | null;
          password_reset_token_state?: string;
          phone?: string | null;
          phone_verified_at?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      institute_auth_refresh_tokens: {
        Row: {
          auth_id: string;
          id: string;
          rotated_at: string;
          session_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          id?: string;
          rotated_at?: string;
          session_id: string;
          token_hash: string;
        };
        Update: {
          auth_id?: string;
          id?: string;
          rotated_at?: string;
          session_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_auth_refresh_tokens_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_auth_refresh_tokens_session";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_auth_sessions: {
        Row: {
          auth_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          ip_address: unknown;
          last_used_at: string;
          refresh_token_hash: string;
          revoked_at: string | null;
          user_agent: string | null;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Update: {
          auth_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash?: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_auth_sessions_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_branches: {
        Row: {
          address: string | null;
          city: string | null;
          code: string;
          created_at: string;
          email: string | null;
          id: string;
          institute_id: string;
          is_default: boolean;
          name: string;
          phone: string | null;
          postal_code: string | null;
          state: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          city?: string | null;
          code: string;
          created_at?: string;
          email?: string | null;
          id?: string;
          institute_id: string;
          is_default?: boolean;
          name: string;
          phone?: string | null;
          postal_code?: string | null;
          state?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          city?: string | null;
          code?: string;
          created_at?: string;
          email?: string | null;
          id?: string;
          institute_id?: string;
          is_default?: boolean;
          name?: string;
          phone?: string | null;
          postal_code?: string | null;
          state?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_branches_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_classrooms: {
        Row: {
          amenities: NonNullable<Json>;
          branch_id: string;
          capacity: number | null;
          code: string;
          created_at: string;
          description: string | null;
          id: string;
          institute_id: string;
          name: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amenities?: NonNullable<Json>;
          branch_id: string;
          capacity?: number | null;
          code: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id: string;
          name: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          amenities?: NonNullable<Json>;
          branch_id?: string;
          capacity?: number | null;
          code?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id?: string;
          name?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_classrooms_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_classrooms_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_employees: {
        Row: {
          created_at: string;
          designation: string;
          employee_code: string;
          employment_type: string;
          id: string;
          institute_id: string;
          joining_date: string | null;
          leaving_date: string | null;
          member_id: string;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          designation: string;
          employee_code: string;
          employment_type: string;
          id?: string;
          institute_id: string;
          joining_date?: string | null;
          leaving_date?: string | null;
          member_id: string;
          status?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          designation?: string;
          employee_code?: string;
          employment_type?: string;
          id?: string;
          institute_id?: string;
          joining_date?: string | null;
          leaving_date?: string | null;
          member_id?: string;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_employees_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_employees_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: true;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_expenses: {
        Row: {
          amount: number;
          branch_id: string | null;
          category: string;
          created_at: string;
          description: string | null;
          expense_code: string;
          expense_date: string;
          file_id: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          paid_to: string | null;
          payment_method: string;
          recorded_by: string;
          title: string;
          transaction_reference: string | null;
          updated_at: string;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          branch_id?: string | null;
          category: string;
          created_at?: string;
          description?: string | null;
          expense_code: string;
          expense_date: string;
          file_id?: string | null;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          paid_to?: string | null;
          payment_method: string;
          recorded_by: string;
          title: string;
          transaction_reference?: string | null;
          updated_at?: string;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Update: {
          amount?: number;
          branch_id?: string | null;
          category?: string;
          created_at?: string;
          description?: string | null;
          expense_code?: string;
          expense_date?: string;
          file_id?: string | null;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          paid_to?: string | null;
          payment_method?: string;
          recorded_by?: string;
          title?: string;
          transaction_reference?: string | null;
          updated_at?: string;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_expenses_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_expenses_file";
            columns: ["institute_id", "file_id"];
            isOneToOne: false;
            referencedRelation: "shared_files";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_expenses_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_expenses_recorded_by";
            columns: ["institute_id", "recorded_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_expenses_voided_by";
            columns: ["institute_id", "voided_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_member_branches: {
        Row: {
          branch_id: string;
          institute_id: string;
          member_id: string;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          institute_id: string;
          member_id: string;
        };
        Update: {
          branch_id?: string;
          institute_id?: string;
          member_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_member_branches_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_member_branches_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_member_branches_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_member_invitations: {
        Row: {
          accepted_at: string | null;
          accepted_auth_id: string | null;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          institute_id: string;
          invited_by_member_id: string;
          member_id: string;
          revoked_at: string | null;
          revoked_by_member_id: string | null;
          sent_at: string;
          status: string;
          token_hash: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_auth_id?: string | null;
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          institute_id: string;
          invited_by_member_id: string;
          member_id: string;
          revoked_at?: string | null;
          revoked_by_member_id?: string | null;
          sent_at?: string;
          status?: string;
          token_hash?: string | null;
          updated_at?: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_auth_id?: string | null;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          institute_id?: string;
          invited_by_member_id?: string;
          member_id?: string;
          revoked_at?: string | null;
          revoked_by_member_id?: string | null;
          sent_at?: string;
          status?: string;
          token_hash?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_member_invitations_accepted_auth";
            columns: ["accepted_auth_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_member_invitations_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_member_invitations_invited_by";
            columns: ["institute_id", "invited_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_member_invitations_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_member_invitations_revoked_by";
            columns: ["institute_id", "revoked_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_member_roles: {
        Row: {
          institute_id: string;
          member_id: string;
          role_id: string;
        };
        ComputedFields: never;
        Insert: {
          institute_id: string;
          member_id: string;
          role_id: string;
        };
        Update: {
          institute_id?: string;
          member_id?: string;
          role_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_member_roles_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_member_roles_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_member_roles_role";
            columns: ["institute_id", "role_id"];
            isOneToOne: false;
            referencedRelation: "institute_roles";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_members: {
        Row: {
          address: string | null;
          auth_id: string | null;
          avatar_url: string | null;
          branch_access_type: string;
          created_at: string;
          date_of_birth: string | null;
          email: string | null;
          first_name: string;
          gender: string | null;
          id: string;
          institute_id: string;
          last_name: string | null;
          notification_preferences: NonNullable<Json>;
          phone: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          auth_id?: string | null;
          avatar_url?: string | null;
          branch_access_type?: string;
          created_at?: string;
          date_of_birth?: string | null;
          email?: string | null;
          first_name: string;
          gender?: string | null;
          id?: string;
          institute_id: string;
          last_name?: string | null;
          notification_preferences?: NonNullable<Json>;
          phone?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          auth_id?: string | null;
          avatar_url?: string | null;
          branch_access_type?: string;
          created_at?: string;
          date_of_birth?: string | null;
          email?: string | null;
          first_name?: string;
          gender?: string | null;
          id?: string;
          institute_id?: string;
          last_name?: string | null;
          notification_preferences?: NonNullable<Json>;
          phone?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_members_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_members_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_notification_deliveries: {
        Row: {
          accepted_at: string | null;
          announcement_id: string | null;
          attempt_count: number;
          billable_unit: string | null;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          cancelled_by_member_id: string | null;
          channel: string;
          created_at: string;
          currency: string | null;
          delivered_at: string | null;
          destination_hash: string;
          destination_masked: string;
          destination_snapshot: string;
          enquiry_id: string | null;
          estimated_amount_micro_paise: number | null;
          estimated_units: number | null;
          fencing_token: number;
          guardian_slot: number | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_simulated: boolean;
          last_error_code: string | null;
          last_error_message: string | null;
          locked_by: string | null;
          locked_until: string | null;
          max_attempts: number;
          member_id: string | null;
          next_attempt_at: string;
          notification_id: string | null;
          price_id: string | null;
          price_micro_paise: number | null;
          price_version: number | null;
          pricing_resolved_at: string | null;
          provider: string;
          provider_config_id: string | null;
          provider_message_id: string | null;
          provider_ownership_model: string;
          read_at: string | null;
          recipient_type: string;
          released_allowance_units: number | null;
          released_at: string | null;
          released_credit_micro_paise: number | null;
          rendered_content: NonNullable<Json>;
          rendered_subject: string | null;
          request_id: string | null;
          request_recipient_id: string | null;
          reservation_status: string | null;
          reserved_allowance_units: number | null;
          reserved_at: string | null;
          reserved_credit_micro_paise: number | null;
          sender_identity_id: string | null;
          settled_amount_micro_paise: number | null;
          settled_at: string | null;
          settled_units: number | null;
          status: string;
          student_id: string | null;
          template_approval_id: string | null;
          template_id: string | null;
          updated_at: string;
          usage_reservation_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          announcement_id?: string | null;
          attempt_count?: number;
          billable_unit?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by_member_id?: string | null;
          channel: string;
          created_at?: string;
          currency?: string | null;
          delivered_at?: string | null;
          destination_hash: string;
          destination_masked: string;
          destination_snapshot: string;
          enquiry_id?: string | null;
          estimated_amount_micro_paise?: number | null;
          estimated_units?: number | null;
          fencing_token?: number;
          guardian_slot?: number | null;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          is_simulated?: boolean;
          last_error_code?: string | null;
          last_error_message?: string | null;
          locked_by?: string | null;
          locked_until?: string | null;
          max_attempts?: number;
          member_id?: string | null;
          next_attempt_at?: string;
          notification_id?: string | null;
          price_id?: string | null;
          price_micro_paise?: number | null;
          price_version?: number | null;
          pricing_resolved_at?: string | null;
          provider: string;
          provider_config_id?: string | null;
          provider_message_id?: string | null;
          provider_ownership_model: string;
          read_at?: string | null;
          recipient_type: string;
          released_allowance_units?: number | null;
          released_at?: string | null;
          released_credit_micro_paise?: number | null;
          rendered_content?: NonNullable<Json>;
          rendered_subject?: string | null;
          request_id?: string | null;
          request_recipient_id?: string | null;
          reservation_status?: string | null;
          reserved_allowance_units?: number | null;
          reserved_at?: string | null;
          reserved_credit_micro_paise?: number | null;
          sender_identity_id?: string | null;
          settled_amount_micro_paise?: number | null;
          settled_at?: string | null;
          settled_units?: number | null;
          status?: string;
          student_id?: string | null;
          template_approval_id?: string | null;
          template_id?: string | null;
          updated_at?: string;
          usage_reservation_id?: string | null;
        };
        Update: {
          accepted_at?: string | null;
          announcement_id?: string | null;
          attempt_count?: number;
          billable_unit?: string | null;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          cancelled_by_member_id?: string | null;
          channel?: string;
          created_at?: string;
          currency?: string | null;
          delivered_at?: string | null;
          destination_hash?: string;
          destination_masked?: string;
          destination_snapshot?: string;
          enquiry_id?: string | null;
          estimated_amount_micro_paise?: number | null;
          estimated_units?: number | null;
          fencing_token?: number;
          guardian_slot?: number | null;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          is_simulated?: boolean;
          last_error_code?: string | null;
          last_error_message?: string | null;
          locked_by?: string | null;
          locked_until?: string | null;
          max_attempts?: number;
          member_id?: string | null;
          next_attempt_at?: string;
          notification_id?: string | null;
          price_id?: string | null;
          price_micro_paise?: number | null;
          price_version?: number | null;
          pricing_resolved_at?: string | null;
          provider?: string;
          provider_config_id?: string | null;
          provider_message_id?: string | null;
          provider_ownership_model?: string;
          read_at?: string | null;
          recipient_type?: string;
          released_allowance_units?: number | null;
          released_at?: string | null;
          released_credit_micro_paise?: number | null;
          rendered_content?: NonNullable<Json>;
          rendered_subject?: string | null;
          request_id?: string | null;
          request_recipient_id?: string | null;
          reservation_status?: string | null;
          reserved_allowance_units?: number | null;
          reserved_at?: string | null;
          reserved_credit_micro_paise?: number | null;
          sender_identity_id?: string | null;
          settled_amount_micro_paise?: number | null;
          settled_at?: string | null;
          settled_units?: number | null;
          status?: string;
          student_id?: string | null;
          template_approval_id?: string | null;
          template_id?: string | null;
          updated_at?: string;
          usage_reservation_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_communication_delivery_price";
            columns: ["price_id"];
            isOneToOne: false;
            referencedRelation: "communication_prices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_deliveries_announcement";
            columns: ["institute_id", "announcement_id"];
            isOneToOne: false;
            referencedRelation: "institute_announcements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_cancelled_by";
            columns: ["institute_id", "cancelled_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_request";
            columns: ["institute_id", "request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_request_recipient";
            columns: ["institute_id", "request_recipient_id"];
            isOneToOne: false;
            referencedRelation: "communication_request_recipients";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_deliveries_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_delivery_usage_reservation";
            columns: ["institute_id", "usage_reservation_id"];
            isOneToOne: false;
            referencedRelation: "communication_usage_reservations";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "institute_notifications";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_provider_config_id_fkey";
            columns: ["provider_config_id"];
            isOneToOne: false;
            referencedRelation: "communication_provider_configs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_sender_identity_id_fkey";
            columns: ["sender_identity_id"];
            isOneToOne: false;
            referencedRelation: "communication_sender_identities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_template_approval_id_fkey";
            columns: ["template_approval_id"];
            isOneToOne: false;
            referencedRelation: "communication_template_approvals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_notification_deliveries_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "communication_templates";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_notifications: {
        Row: {
          action_data: NonNullable<Json>;
          announcement_id: string | null;
          communication_request_id: string | null;
          created_at: string;
          event_key: string;
          expires_at: string | null;
          id: string;
          institute_id: string;
          member_id: string | null;
          message: string;
          notification_type: string;
          read_at: string | null;
          student_id: string | null;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          action_data?: NonNullable<Json>;
          announcement_id?: string | null;
          communication_request_id?: string | null;
          created_at?: string;
          event_key: string;
          expires_at?: string | null;
          id?: string;
          institute_id: string;
          member_id?: string | null;
          message: string;
          notification_type: string;
          read_at?: string | null;
          student_id?: string | null;
          title: string;
        };
        Update: {
          action_data?: NonNullable<Json>;
          announcement_id?: string | null;
          communication_request_id?: string | null;
          created_at?: string;
          event_key?: string;
          expires_at?: string | null;
          id?: string;
          institute_id?: string;
          member_id?: string | null;
          message?: string;
          notification_type?: string;
          read_at?: string | null;
          student_id?: string | null;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_notification_announcement";
            columns: ["institute_id", "announcement_id"];
            isOneToOne: false;
            referencedRelation: "institute_announcements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_notification_comm_request";
            columns: ["institute_id", "communication_request_id"];
            isOneToOne: false;
            referencedRelation: "communication_requests";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_notification_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_institute_notification_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "institute_notifications_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_permissions: {
        Row: {
          description: string | null;
          id: string;
          key: string;
          module: string;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          id?: string;
          key: string;
          module: string;
        };
        Update: {
          description?: string | null;
          id?: string;
          key?: string;
          module?: string;
        };
        Relationships: [];
      };
      institute_professors: {
        Row: {
          bio: string | null;
          created_at: string;
          id: string;
          institute_id: string;
          member_id: string;
          professor_code: string;
          qualifications: string | null;
          status: string;
          teaching_experience_months: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          bio?: string | null;
          created_at?: string;
          id?: string;
          institute_id: string;
          member_id: string;
          professor_code: string;
          qualifications?: string | null;
          status?: string;
          teaching_experience_months?: number | null;
          updated_at?: string;
        };
        Update: {
          bio?: string | null;
          created_at?: string;
          id?: string;
          institute_id?: string;
          member_id?: string;
          professor_code?: string;
          qualifications?: string | null;
          status?: string;
          teaching_experience_months?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_professors_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_professors_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: true;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_role_permissions: {
        Row: {
          institute_id: string;
          permission_id: string;
          role_id: string;
        };
        ComputedFields: never;
        Insert: {
          institute_id: string;
          permission_id: string;
          role_id: string;
        };
        Update: {
          institute_id?: string;
          permission_id?: string;
          role_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_role_permissions_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_role_permissions_permission";
            columns: ["permission_id"];
            isOneToOne: false;
            referencedRelation: "institute_permissions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_institute_role_permissions_role";
            columns: ["institute_id", "role_id"];
            isOneToOne: false;
            referencedRelation: "institute_roles";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institute_roles: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          institute_id: string;
          name: string;
          status: string;
          system_key: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id: string;
          name: string;
          status?: string;
          system_key?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          institute_id?: string;
          name?: string;
          status?: string;
          system_key?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institute_roles_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      institute_websites: {
        Row: {
          created_at: string;
          created_by: string | null;
          draft_config: NonNullable<Json>;
          draft_revision: number;
          first_published_at: string | null;
          id: string;
          institute_id: string;
          published_at: string | null;
          published_config: Json | null;
          published_revision: number | null;
          slug: string;
          status: string;
          unpublished_at: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          draft_config: NonNullable<Json>;
          draft_revision?: number;
          first_published_at?: string | null;
          id?: string;
          institute_id: string;
          published_at?: string | null;
          published_config?: Json | null;
          published_revision?: number | null;
          slug: string;
          status?: string;
          unpublished_at?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          draft_config?: NonNullable<Json>;
          draft_revision?: number;
          first_published_at?: string | null;
          id?: string;
          institute_id?: string;
          published_at?: string | null;
          published_config?: Json | null;
          published_revision?: number | null;
          slug?: string;
          status?: string;
          unpublished_at?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "institute_websites_created_by_member_fk";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "institute_websites_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: true;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "institute_websites_updated_by_member_fk";
            columns: ["institute_id", "updated_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      institutes: {
        Row: {
          address: string | null;
          branding: NonNullable<Json>;
          city: string | null;
          code: string;
          country_code: string;
          created_at: string;
          currency: string;
          description: string | null;
          email: string | null;
          gstin: string | null;
          id: string;
          legal_name: string | null;
          name: string;
          owner_member_id: string;
          phone: string | null;
          postal_code: string | null;
          settings: NonNullable<Json>;
          slug: string;
          state: string | null;
          status: string;
          timezone: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          branding?: NonNullable<Json>;
          city?: string | null;
          code: string;
          country_code?: string;
          created_at?: string;
          currency?: string;
          description?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          legal_name?: string | null;
          name: string;
          owner_member_id: string;
          phone?: string | null;
          postal_code?: string | null;
          settings?: NonNullable<Json>;
          slug: string;
          state?: string | null;
          status?: string;
          timezone?: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          branding?: NonNullable<Json>;
          city?: string | null;
          code?: string;
          country_code?: string;
          created_at?: string;
          currency?: string;
          description?: string | null;
          email?: string | null;
          gstin?: string | null;
          id?: string;
          legal_name?: string | null;
          name?: string;
          owner_member_id?: string;
          phone?: string | null;
          postal_code?: string | null;
          settings?: NonNullable<Json>;
          slug?: string;
          state?: string | null;
          status?: string;
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_institutes_owner_member";
            columns: ["id", "owner_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      platform_auth: {
        Row: {
          activation_sent_at: string | null;
          activation_token_expires_at: string | null;
          activation_token_hash: string | null;
          avatar_url: string | null;
          created_at: string;
          email: string;
          email_verified_at: string | null;
          first_name: string;
          id: string;
          last_login_at: string | null;
          last_name: string | null;
          mfa_enabled_at: string | null;
          mfa_secret_encrypted: string | null;
          password_hash: string | null;
          phone: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          activation_sent_at?: string | null;
          activation_token_expires_at?: string | null;
          activation_token_hash?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          email: string;
          email_verified_at?: string | null;
          first_name: string;
          id?: string;
          last_login_at?: string | null;
          last_name?: string | null;
          mfa_enabled_at?: string | null;
          mfa_secret_encrypted?: string | null;
          password_hash?: string | null;
          phone?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          activation_sent_at?: string | null;
          activation_token_expires_at?: string | null;
          activation_token_hash?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          email?: string;
          email_verified_at?: string | null;
          first_name?: string;
          id?: string;
          last_login_at?: string | null;
          last_name?: string | null;
          mfa_enabled_at?: string | null;
          mfa_secret_encrypted?: string | null;
          password_hash?: string | null;
          phone?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_auth_refresh_tokens: {
        Row: {
          auth_id: string;
          id: string;
          rotated_at: string;
          session_id: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          id?: string;
          rotated_at?: string;
          session_id: string;
          token_hash: string;
        };
        Update: {
          auth_id?: string;
          id?: string;
          rotated_at?: string;
          session_id?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_auth_refresh_tokens_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_auth_refresh_tokens_session";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_auth_roles: {
        Row: {
          auth_id: string;
          role_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          role_id: string;
        };
        Update: {
          auth_id?: string;
          role_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_auth_roles_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_auth_roles_role";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "platform_roles";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_auth_sessions: {
        Row: {
          auth_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          ip_address: unknown;
          last_used_at: string;
          refresh_token_hash: string;
          revoked_at: string | null;
          user_agent: string | null;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Update: {
          auth_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash?: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_auth_sessions_auth";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_features: {
        Row: {
          created_at: string;
          description: string | null;
          entitlement_scope: string;
          feature_type: string;
          id: string;
          key: string;
          name: string;
          status: string;
          unit: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          entitlement_scope?: string;
          feature_type: string;
          id?: string;
          key: string;
          name: string;
          status?: string;
          unit?: string | null;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          entitlement_scope?: string;
          feature_type?: string;
          id?: string;
          key?: string;
          name?: string;
          status?: string;
          unit?: string | null;
        };
        Relationships: [];
      };
      platform_permissions: {
        Row: {
          description: string | null;
          id: string;
          key: string;
          module: string;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          id?: string;
          key: string;
          module: string;
        };
        Update: {
          description?: string | null;
          id?: string;
          key?: string;
          module?: string;
        };
        Relationships: [];
      };
      platform_plan_entitlements: {
        Row: {
          feature_id: string;
          is_enabled: boolean;
          limit_value: number | null;
          plan_version_id: string;
        };
        ComputedFields: never;
        Insert: {
          feature_id: string;
          is_enabled?: boolean;
          limit_value?: number | null;
          plan_version_id: string;
        };
        Update: {
          feature_id?: string;
          is_enabled?: boolean;
          limit_value?: number | null;
          plan_version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_plan_entitlements_feature";
            columns: ["feature_id"];
            isOneToOne: false;
            referencedRelation: "platform_features";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_plan_entitlements_version";
            columns: ["plan_version_id"];
            isOneToOne: false;
            referencedRelation: "platform_plan_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_plan_versions: {
        Row: {
          billing_interval: string;
          created_at: string;
          created_by: string;
          currency: string;
          effective_from: string;
          id: string;
          plan_id: string;
          price: number;
          status: string;
          trial_days: number;
          version_number: number;
        };
        ComputedFields: never;
        Insert: {
          billing_interval: string;
          created_at?: string;
          created_by: string;
          currency: string;
          effective_from: string;
          id?: string;
          plan_id: string;
          price: number;
          status?: string;
          trial_days?: number;
          version_number: number;
        };
        Update: {
          billing_interval?: string;
          created_at?: string;
          created_by?: string;
          currency?: string;
          effective_from?: string;
          id?: string;
          plan_id?: string;
          price?: number;
          status?: string;
          trial_days?: number;
          version_number?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_plan_versions_created_by";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_plan_versions_plan";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "platform_plans";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_plans: {
        Row: {
          code: string;
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          sort_order: number;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          sort_order?: number;
          status?: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          sort_order?: number;
          status?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_role_permissions: {
        Row: {
          permission_id: string;
          role_id: string;
        };
        ComputedFields: never;
        Insert: {
          permission_id: string;
          role_id: string;
        };
        Update: {
          permission_id?: string;
          role_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_role_permissions_permission";
            columns: ["permission_id"];
            isOneToOne: false;
            referencedRelation: "platform_permissions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_role_permissions_role";
            columns: ["role_id"];
            isOneToOne: false;
            referencedRelation: "platform_roles";
            referencedColumns: ["id"];
          },
        ];
      };
      platform_roles: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          status: string;
          system_key: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          status?: string;
          system_key?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          status?: string;
          system_key?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      platform_subscription_overrides: {
        Row: {
          created_at: string;
          created_by: string;
          feature_id: string;
          is_enabled: boolean;
          limit_value: number | null;
          owner_auth_id: string;
          reason: string;
          subscription_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          feature_id: string;
          is_enabled: boolean;
          limit_value?: number | null;
          owner_auth_id: string;
          reason: string;
          subscription_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          feature_id?: string;
          is_enabled?: boolean;
          limit_value?: number | null;
          owner_auth_id?: string;
          reason?: string;
          subscription_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_subscription_overrides_created_by";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_subscription_overrides_feature";
            columns: ["feature_id"];
            isOneToOne: false;
            referencedRelation: "platform_features";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_subscription_overrides_subscription";
            columns: ["owner_auth_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "platform_subscriptions";
            referencedColumns: ["owner_auth_id", "id"];
          },
        ];
      };
      platform_subscription_trial_claims: {
        Row: {
          claimed_at: string;
          created_at: string;
          email_verified_at: string;
          id: string;
          owner_auth_id: string;
          phone_verified_at: string | null;
          plan_version_id: string;
          subscription_id: string;
          trial_ends_at: string;
        };
        ComputedFields: never;
        Insert: {
          claimed_at?: string;
          created_at?: string;
          email_verified_at: string;
          id?: string;
          owner_auth_id: string;
          phone_verified_at?: string | null;
          plan_version_id: string;
          subscription_id: string;
          trial_ends_at: string;
        };
        Update: {
          claimed_at?: string;
          created_at?: string;
          email_verified_at?: string;
          id?: string;
          owner_auth_id?: string;
          phone_verified_at?: string | null;
          plan_version_id?: string;
          subscription_id?: string;
          trial_ends_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_trial_claims_owner";
            columns: ["owner_auth_id"];
            isOneToOne: true;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_trial_claims_plan_version";
            columns: ["plan_version_id"];
            isOneToOne: false;
            referencedRelation: "platform_plan_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_trial_claims_subscription";
            columns: ["owner_auth_id", "subscription_id"];
            isOneToOne: false;
            referencedRelation: "platform_subscriptions";
            referencedColumns: ["owner_auth_id", "id"];
          },
        ];
      };
      platform_subscriptions: {
        Row: {
          agreed_price: number;
          auto_renew: boolean;
          billing_interval: string;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          created_at: string;
          created_by: string | null;
          currency: string;
          ends_at: string;
          grace_ends_at: string | null;
          id: string;
          owner_auth_id: string;
          plan_version_id: string;
          previous_subscription_id: string | null;
          starts_at: string;
          status: string;
          subscription_code: string;
          trial_ends_at: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          agreed_price: number;
          auto_renew?: boolean;
          billing_interval: string;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          currency: string;
          ends_at: string;
          grace_ends_at?: string | null;
          id?: string;
          owner_auth_id: string;
          plan_version_id: string;
          previous_subscription_id?: string | null;
          starts_at: string;
          status: string;
          subscription_code: string;
          trial_ends_at?: string | null;
          updated_at?: string;
        };
        Update: {
          agreed_price?: number;
          auto_renew?: boolean;
          billing_interval?: string;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          currency?: string;
          ends_at?: string;
          grace_ends_at?: string | null;
          id?: string;
          owner_auth_id?: string;
          plan_version_id?: string;
          previous_subscription_id?: string | null;
          starts_at?: string;
          status?: string;
          subscription_code?: string;
          trial_ends_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_platform_subscriptions_created_by";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_subscriptions_owner_auth";
            columns: ["owner_auth_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_subscriptions_plan_version";
            columns: ["plan_version_id"];
            isOneToOne: false;
            referencedRelation: "platform_plan_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_platform_subscriptions_previous";
            columns: ["owner_auth_id", "previous_subscription_id"];
            isOneToOne: false;
            referencedRelation: "platform_subscriptions";
            referencedColumns: ["owner_auth_id", "id"];
          },
        ];
      };
      shared_files: {
        Row: {
          checksum: string | null;
          created_at: string;
          deleted_at: string | null;
          id: string;
          institute_id: string | null;
          mime_type: string;
          original_filename: string;
          size_bytes: number;
          status: string;
          storage_key: string;
          storage_provider: string;
          uploaded_by_member_id: string | null;
          uploaded_by_platform_auth_id: string | null;
          uploaded_by_student_id: string | null;
          visibility: string;
        };
        ComputedFields: never;
        Insert: {
          checksum?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          institute_id?: string | null;
          mime_type: string;
          original_filename: string;
          size_bytes?: number;
          status?: string;
          storage_key: string;
          storage_provider: string;
          uploaded_by_member_id?: string | null;
          uploaded_by_platform_auth_id?: string | null;
          uploaded_by_student_id?: string | null;
          visibility?: string;
        };
        Update: {
          checksum?: string | null;
          created_at?: string;
          deleted_at?: string | null;
          id?: string;
          institute_id?: string | null;
          mime_type?: string;
          original_filename?: string;
          size_bytes?: number;
          status?: string;
          storage_key?: string;
          storage_provider?: string;
          uploaded_by_member_id?: string | null;
          uploaded_by_platform_auth_id?: string | null;
          uploaded_by_student_id?: string | null;
          visibility?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_shared_files_member";
            columns: ["institute_id", "uploaded_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_shared_files_platform_auth";
            columns: ["uploaded_by_platform_auth_id"];
            isOneToOne: false;
            referencedRelation: "platform_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_shared_files_student";
            columns: ["institute_id", "uploaded_by_student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "shared_files_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      shared_outbox_events: {
        Row: {
          aggregate_id: string;
          aggregate_type: string;
          attempt_count: number;
          available_at: string;
          created_at: string;
          event_type: string;
          event_version: number;
          fencing_token: number;
          id: string;
          idempotency_key: string;
          institute_id: string | null;
          last_error: string | null;
          locked_by: string | null;
          locked_until: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          aggregate_id: string;
          aggregate_type: string;
          attempt_count?: number;
          available_at?: string;
          created_at?: string;
          event_type: string;
          event_version?: number;
          fencing_token?: number;
          id?: string;
          idempotency_key: string;
          institute_id?: string | null;
          last_error?: string | null;
          locked_by?: string | null;
          locked_until?: string | null;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          status?: string;
        };
        Update: {
          aggregate_id?: string;
          aggregate_type?: string;
          attempt_count?: number;
          available_at?: string;
          created_at?: string;
          event_type?: string;
          event_version?: number;
          fencing_token?: number;
          id?: string;
          idempotency_key?: string;
          institute_id?: string | null;
          last_error?: string | null;
          locked_by?: string | null;
          locked_until?: string | null;
          payload?: NonNullable<Json>;
          processed_at?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shared_outbox_events_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_achievement_consents: {
        Row: {
          achievement_id: string;
          consenting_party_name: string;
          consenting_party_type: string;
          evidence_document_id: string | null;
          granted_at: string;
          granted_by_member_id: string | null;
          granted_by_student_auth_id: string | null;
          guardian_relationship: string | null;
          id: string;
          institute_id: string;
          permitted_fields: string[];
          status: string;
          student_id: string;
          withdrawal_reason: string | null;
          withdrawn_at: string | null;
          withdrawn_by_member_id: string | null;
          withdrawn_by_student_auth_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          achievement_id: string;
          consenting_party_name: string;
          consenting_party_type: string;
          evidence_document_id?: string | null;
          granted_at?: string;
          granted_by_member_id?: string | null;
          granted_by_student_auth_id?: string | null;
          guardian_relationship?: string | null;
          id?: string;
          institute_id: string;
          permitted_fields: string[];
          status?: string;
          student_id: string;
          withdrawal_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by_member_id?: string | null;
          withdrawn_by_student_auth_id?: string | null;
        };
        Update: {
          achievement_id?: string;
          consenting_party_name?: string;
          consenting_party_type?: string;
          evidence_document_id?: string | null;
          granted_at?: string;
          granted_by_member_id?: string | null;
          granted_by_student_auth_id?: string | null;
          guardian_relationship?: string | null;
          id?: string;
          institute_id?: string;
          permitted_fields?: string[];
          status?: string;
          student_id?: string;
          withdrawal_reason?: string | null;
          withdrawn_at?: string | null;
          withdrawn_by_member_id?: string | null;
          withdrawn_by_student_auth_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_achievement_consent_achievement";
            columns: ["institute_id", "achievement_id"];
            isOneToOne: false;
            referencedRelation: "student_achievements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_document";
            columns: ["institute_id", "evidence_document_id"];
            isOneToOne: false;
            referencedRelation: "student_documents";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_member_actor";
            columns: ["institute_id", "granted_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_student_actor";
            columns: ["granted_by_student_auth_id"];
            isOneToOne: false;
            referencedRelation: "student_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_withdraw_member";
            columns: ["institute_id", "withdrawn_by_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_achievement_consent_withdraw_student";
            columns: ["withdrawn_by_student_auth_id"];
            isOneToOne: false;
            referencedRelation: "student_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      student_achievement_events: {
        Row: {
          achievement_id: string;
          action: string;
          actor_member_id: string | null;
          actor_student_auth_id: string | null;
          actor_type: string;
          created_at: string;
          event_data: NonNullable<Json>;
          id: string;
          institute_id: string;
          new_status: string | null;
          previous_status: string | null;
          reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          achievement_id: string;
          action: string;
          actor_member_id?: string | null;
          actor_student_auth_id?: string | null;
          actor_type: string;
          created_at?: string;
          event_data?: NonNullable<Json>;
          id?: string;
          institute_id: string;
          new_status?: string | null;
          previous_status?: string | null;
          reason?: string | null;
        };
        Update: {
          achievement_id?: string;
          action?: string;
          actor_member_id?: string | null;
          actor_student_auth_id?: string | null;
          actor_type?: string;
          created_at?: string;
          event_data?: NonNullable<Json>;
          id?: string;
          institute_id?: string;
          new_status?: string | null;
          previous_status?: string | null;
          reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_achievement_event_achievement";
            columns: ["institute_id", "achievement_id"];
            isOneToOne: false;
            referencedRelation: "student_achievements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_event_member";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_event_student";
            columns: ["actor_student_auth_id"];
            isOneToOne: false;
            referencedRelation: "student_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      student_achievements: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          category: string;
          created_at: string;
          display_order: number;
          external_description: string | null;
          external_marketing_description: string | null;
          external_source_name: string | null;
          external_title: string | null;
          external_year: number | null;
          externally_verified_by: string | null;
          id: string;
          institute_id: string;
          invalidated_at: string | null;
          invalidation_reason: string | null;
          is_featured: boolean;
          public_display: NonNullable<Json>;
          publish_ends_at: string | null;
          publish_starts_at: string | null;
          published_at: string | null;
          ranking_entry_id: string | null;
          reward_award_id: string | null;
          source_type: string;
          status: string;
          student_id: string | null;
          unpublished_at: string | null;
          updated_at: string;
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          category: string;
          created_at?: string;
          display_order?: number;
          external_description?: string | null;
          external_marketing_description?: string | null;
          external_source_name?: string | null;
          external_title?: string | null;
          external_year?: number | null;
          externally_verified_by?: string | null;
          id?: string;
          institute_id: string;
          invalidated_at?: string | null;
          invalidation_reason?: string | null;
          is_featured?: boolean;
          public_display?: NonNullable<Json>;
          publish_ends_at?: string | null;
          publish_starts_at?: string | null;
          published_at?: string | null;
          ranking_entry_id?: string | null;
          reward_award_id?: string | null;
          source_type?: string;
          status?: string;
          student_id?: string | null;
          unpublished_at?: string | null;
          updated_at?: string;
          verified_at?: string | null;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          category?: string;
          created_at?: string;
          display_order?: number;
          external_description?: string | null;
          external_marketing_description?: string | null;
          external_source_name?: string | null;
          external_title?: string | null;
          external_year?: number | null;
          externally_verified_by?: string | null;
          id?: string;
          institute_id?: string;
          invalidated_at?: string | null;
          invalidation_reason?: string | null;
          is_featured?: boolean;
          public_display?: NonNullable<Json>;
          publish_ends_at?: string | null;
          publish_starts_at?: string | null;
          published_at?: string | null;
          ranking_entry_id?: string | null;
          reward_award_id?: string | null;
          source_type?: string;
          status?: string;
          student_id?: string | null;
          unpublished_at?: string | null;
          updated_at?: string;
          verified_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_achievement_approver";
            columns: ["institute_id", "approved_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_external_verifier";
            columns: ["institute_id", "externally_verified_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_rank_entry";
            columns: ["institute_id", "ranking_entry_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_ranking_entries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_reward";
            columns: ["institute_id", "reward_award_id"];
            isOneToOne: false;
            referencedRelation: "academic_exam_reward_awards";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_achievement_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_auth: {
        Row: {
          activation_expires_at: string | null;
          activation_token_hash: string | null;
          created_at: string;
          email: string | null;
          email_verified_at: string | null;
          id: string;
          last_login_at: string | null;
          login_code: string;
          password_hash: string | null;
          password_reset_expires_at: string | null;
          password_reset_token_hash: string | null;
          phone: string | null;
          status: string;
          suspended_at: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          activation_expires_at?: string | null;
          activation_token_hash?: string | null;
          created_at?: string;
          email?: string | null;
          email_verified_at?: string | null;
          id?: string;
          last_login_at?: string | null;
          login_code: string;
          password_hash?: string | null;
          password_reset_expires_at?: string | null;
          password_reset_token_hash?: string | null;
          phone?: string | null;
          status?: string;
          suspended_at?: string | null;
          updated_at?: string;
        };
        Update: {
          activation_expires_at?: string | null;
          activation_token_hash?: string | null;
          created_at?: string;
          email?: string | null;
          email_verified_at?: string | null;
          id?: string;
          last_login_at?: string | null;
          login_code?: string;
          password_hash?: string | null;
          password_reset_expires_at?: string | null;
          password_reset_token_hash?: string | null;
          phone?: string | null;
          status?: string;
          suspended_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      student_auth_events: {
        Row: {
          actor_member_id: string | null;
          auth_id: string;
          created_at: string;
          event_type: string;
          id: string;
          institute_id: string | null;
          metadata: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          actor_member_id?: string | null;
          auth_id: string;
          created_at?: string;
          event_type: string;
          id?: string;
          institute_id?: string | null;
          metadata?: NonNullable<Json>;
        };
        Update: {
          actor_member_id?: string | null;
          auth_id?: string;
          created_at?: string;
          event_type?: string;
          id?: string;
          institute_id?: string | null;
          metadata?: NonNullable<Json>;
        };
        Relationships: [
          {
            foreignKeyName: "student_auth_events_actor_member_id_fkey";
            columns: ["actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "student_auth_events_auth_id_fkey";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "student_auth";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "student_auth_events_institute_id_fkey";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_auth_sessions: {
        Row: {
          auth_id: string;
          created_at: string;
          expires_at: string;
          id: string;
          ip_address: unknown;
          last_used_at: string;
          refresh_token_hash: string;
          revoked_at: string | null;
          user_agent: string | null;
        };
        ComputedFields: never;
        Insert: {
          auth_id: string;
          created_at?: string;
          expires_at: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Update: {
          auth_id?: string;
          created_at?: string;
          expires_at?: string;
          id?: string;
          ip_address?: unknown;
          last_used_at?: string;
          refresh_token_hash?: string;
          revoked_at?: string | null;
          user_agent?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "student_auth_sessions_auth_id_fkey";
            columns: ["auth_id"];
            isOneToOne: false;
            referencedRelation: "student_auth";
            referencedColumns: ["id"];
          },
        ];
      };
      student_batch_assignments: {
        Row: {
          assigned_by: string;
          batch_id: string;
          change_reason: string | null;
          created_at: string;
          end_date: string | null;
          enrollment_id: string;
          id: string;
          institute_id: string;
          roll_number: string | null;
          start_date: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          assigned_by: string;
          batch_id: string;
          change_reason?: string | null;
          created_at?: string;
          end_date?: string | null;
          enrollment_id: string;
          id?: string;
          institute_id: string;
          roll_number?: string | null;
          start_date: string;
          updated_at?: string;
        };
        Update: {
          assigned_by?: string;
          batch_id?: string;
          change_reason?: string | null;
          created_at?: string;
          end_date?: string | null;
          enrollment_id?: string;
          id?: string;
          institute_id?: string;
          roll_number?: string | null;
          start_date?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_batch_assignments_assigned_by";
            columns: ["institute_id", "assigned_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_batch_assignments_batch";
            columns: ["institute_id", "batch_id"];
            isOneToOne: false;
            referencedRelation: "academic_batches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_batch_assignments_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: false;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_batch_assignments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_documents: {
        Row: {
          created_at: string;
          description: string | null;
          document_type: string;
          file_id: string;
          id: string;
          institute_id: string;
          name: string;
          student_id: string;
          updated_at: string;
          uploaded_by: string;
          verification_status: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          description?: string | null;
          document_type: string;
          file_id: string;
          id?: string;
          institute_id: string;
          name: string;
          student_id: string;
          updated_at?: string;
          uploaded_by: string;
          verification_status?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          document_type?: string;
          file_id?: string;
          id?: string;
          institute_id?: string;
          name?: string;
          student_id?: string;
          updated_at?: string;
          uploaded_by?: string;
          verification_status?: string;
          verified_at?: string | null;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_documents_file";
            columns: ["institute_id", "file_id"];
            isOneToOne: false;
            referencedRelation: "shared_files";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_documents_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_documents_uploaded_by";
            columns: ["institute_id", "uploaded_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_documents_verified_by";
            columns: ["institute_id", "verified_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_enquiries: {
        Row: {
          assigned_member_id: string | null;
          branch_id: string | null;
          contact_consent_at: string | null;
          converted_at: string | null;
          created_at: string;
          created_by: string | null;
          email: string | null;
          enquiry_code: string;
          guardian_name: string | null;
          guardian_phone: string | null;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          lost_reason: string | null;
          message: string | null;
          phone: string | null;
          privacy_acknowledged_at: string | null;
          privacy_policy_reference: string | null;
          source: string;
          source_details: NonNullable<Json>;
          status: string;
          student_id: string | null;
          student_name: string;
          updated_at: string;
          website_attribution: Json | null;
          website_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          assigned_member_id?: string | null;
          branch_id?: string | null;
          contact_consent_at?: string | null;
          converted_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          enquiry_code: string;
          guardian_name?: string | null;
          guardian_phone?: string | null;
          id?: string;
          idempotency_key?: string | null;
          institute_id: string;
          lost_reason?: string | null;
          message?: string | null;
          phone?: string | null;
          privacy_acknowledged_at?: string | null;
          privacy_policy_reference?: string | null;
          source: string;
          source_details?: NonNullable<Json>;
          status?: string;
          student_id?: string | null;
          student_name: string;
          updated_at?: string;
          website_attribution?: Json | null;
          website_id?: string | null;
        };
        Update: {
          assigned_member_id?: string | null;
          branch_id?: string | null;
          contact_consent_at?: string | null;
          converted_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          email?: string | null;
          enquiry_code?: string;
          guardian_name?: string | null;
          guardian_phone?: string | null;
          id?: string;
          idempotency_key?: string | null;
          institute_id?: string;
          lost_reason?: string | null;
          message?: string | null;
          phone?: string | null;
          privacy_acknowledged_at?: string | null;
          privacy_policy_reference?: string | null;
          source?: string;
          source_details?: NonNullable<Json>;
          status?: string;
          student_id?: string | null;
          student_name?: string;
          updated_at?: string;
          website_attribution?: Json | null;
          website_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_enquiries_assigned_member";
            columns: ["institute_id", "assigned_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiries_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiries_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiries_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_enquiries_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiries_website";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_enquiry_courses: {
        Row: {
          course_id: string;
          enquiry_id: string;
          institute_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          enquiry_id: string;
          institute_id: string;
        };
        Update: {
          course_id?: string;
          enquiry_id?: string;
          institute_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_enquiry_courses_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiry_courses_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiry_courses_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_enquiry_followups: {
        Row: {
          completed_at: string | null;
          created_at: string;
          enquiry_id: string;
          followup_at: string | null;
          id: string;
          institute_id: string;
          interaction_type: string;
          member_id: string;
          notes: string | null;
          outcome: string | null;
          status: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          enquiry_id: string;
          followup_at?: string | null;
          id?: string;
          institute_id: string;
          interaction_type: string;
          member_id: string;
          notes?: string | null;
          outcome?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          enquiry_id?: string;
          followup_at?: string | null;
          id?: string;
          institute_id?: string;
          interaction_type?: string;
          member_id?: string;
          notes?: string | null;
          outcome?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_enquiry_followups_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enquiry_followups_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_enquiry_followups_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_enrollments: {
        Row: {
          admission_date: string;
          admitted_by: string;
          branch_id: string;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          completed_at: string | null;
          course_id: string;
          created_at: string;
          enquiry_id: string | null;
          enrollment_code: string;
          expected_end_date: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          notes: string | null;
          session_id: string | null;
          start_date: string | null;
          status: string;
          student_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          admission_date?: string;
          admitted_by: string;
          branch_id: string;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          completed_at?: string | null;
          course_id: string;
          created_at?: string;
          enquiry_id?: string | null;
          enrollment_code: string;
          expected_end_date?: string | null;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          notes?: string | null;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          student_id: string;
          updated_at?: string;
        };
        Update: {
          admission_date?: string;
          admitted_by?: string;
          branch_id?: string;
          cancellation_reason?: string | null;
          cancelled_at?: string | null;
          completed_at?: string | null;
          course_id?: string;
          created_at?: string;
          enquiry_id?: string | null;
          enrollment_code?: string;
          expected_end_date?: string | null;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          notes?: string | null;
          session_id?: string | null;
          start_date?: string | null;
          status?: string;
          student_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_enrollments_admitted_by";
            columns: ["institute_id", "admitted_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_course";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_enquiry";
            columns: ["institute_id", "enquiry_id"];
            isOneToOne: false;
            referencedRelation: "student_enquiries";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_session";
            columns: ["institute_id", "session_id"];
            isOneToOne: false;
            referencedRelation: "academic_sessions";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_enrollments_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_fee_adjustments: {
        Row: {
          adjustment_type: string;
          amount: number;
          created_at: string;
          created_by: string;
          direction: string;
          effective_date: string;
          fee_agreement_id: string;
          id: string;
          idempotency_key: string;
          institute_id: string;
          reason: string;
          reverses_adjustment_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          adjustment_type: string;
          amount: number;
          created_at?: string;
          created_by: string;
          direction: string;
          effective_date?: string;
          fee_agreement_id: string;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          reason: string;
          reverses_adjustment_id?: string | null;
        };
        Update: {
          adjustment_type?: string;
          amount?: number;
          created_at?: string;
          created_by?: string;
          direction?: string;
          effective_date?: string;
          fee_agreement_id?: string;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          reason?: string;
          reverses_adjustment_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_adjustments_agreement";
            columns: ["institute_id", "fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_adjustments_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_adjustments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_fee_adjustments_reversal";
            columns: ["institute_id", "reverses_adjustment_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_adjustments";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_fee_agreements: {
        Row: {
          additional_charges: NonNullable<Json>;
          agreed_amount: number;
          agreed_at: string;
          agreed_by: string;
          base_amount: number;
          created_at: string;
          currency: string;
          discount_amount: number;
          discount_reason: string | null;
          discount_type: string | null;
          discount_value: number;
          enrollment_id: string;
          id: string;
          institute_id: string;
          notes: string | null;
          scholarship_amount: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          additional_charges?: NonNullable<Json>;
          agreed_amount: number;
          agreed_at?: string;
          agreed_by: string;
          base_amount: number;
          created_at?: string;
          currency: string;
          discount_amount?: number;
          discount_reason?: string | null;
          discount_type?: string | null;
          discount_value?: number;
          enrollment_id: string;
          id?: string;
          institute_id: string;
          notes?: string | null;
          scholarship_amount?: number;
          updated_at?: string;
        };
        Update: {
          additional_charges?: NonNullable<Json>;
          agreed_amount?: number;
          agreed_at?: string;
          agreed_by?: string;
          base_amount?: number;
          created_at?: string;
          currency?: string;
          discount_amount?: number;
          discount_reason?: string | null;
          discount_type?: string | null;
          discount_value?: number;
          enrollment_id?: string;
          id?: string;
          institute_id?: string;
          notes?: string | null;
          scholarship_amount?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_agreements_agreed_by";
            columns: ["institute_id", "agreed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_agreements_enrollment";
            columns: ["institute_id", "enrollment_id"];
            isOneToOne: true;
            referencedRelation: "student_enrollments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_agreements_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_fee_installments: {
        Row: {
          amount: number;
          created_at: string;
          created_by: string;
          due_date: string;
          fee_agreement_id: string;
          id: string;
          installment_number: number;
          institute_id: string;
          name: string | null;
          reschedule_reason: string | null;
          superseded_at: string | null;
          superseded_by: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          created_at?: string;
          created_by: string;
          due_date: string;
          fee_agreement_id: string;
          id?: string;
          installment_number: number;
          institute_id: string;
          name?: string | null;
          reschedule_reason?: string | null;
          superseded_at?: string | null;
          superseded_by?: string | null;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          created_by?: string;
          due_date?: string;
          fee_agreement_id?: string;
          id?: string;
          installment_number?: number;
          institute_id?: string;
          name?: string | null;
          reschedule_reason?: string | null;
          superseded_at?: string | null;
          superseded_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_installments_agreement";
            columns: ["institute_id", "fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_installments_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_installments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      student_fee_payment_allocations: {
        Row: {
          allocated_by: string;
          amount: number;
          created_at: string;
          entry_type: string;
          fee_agreement_id: string;
          id: string;
          installment_id: string;
          institute_id: string;
          payment_id: string;
          reason: string | null;
          refund_id: string | null;
          reverses_allocation_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          allocated_by: string;
          amount: number;
          created_at?: string;
          entry_type?: string;
          fee_agreement_id: string;
          id?: string;
          installment_id: string;
          institute_id: string;
          payment_id: string;
          reason?: string | null;
          refund_id?: string | null;
          reverses_allocation_id?: string | null;
        };
        Update: {
          allocated_by?: string;
          amount?: number;
          created_at?: string;
          entry_type?: string;
          fee_agreement_id?: string;
          id?: string;
          installment_id?: string;
          institute_id?: string;
          payment_id?: string;
          reason?: string | null;
          refund_id?: string | null;
          reverses_allocation_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_payment_allocations_agreement";
            columns: ["institute_id", "fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_allocated_by";
            columns: ["institute_id", "allocated_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_installment";
            columns: ["institute_id", "installment_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_installments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_payment";
            columns: ["institute_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_payments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_refund";
            columns: ["institute_id", "refund_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_refunds";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payment_allocations_reversal";
            columns: ["institute_id", "reverses_allocation_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_payment_allocations";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_fee_payments: {
        Row: {
          amount: number;
          branch_id: string;
          fee_agreement_id: string;
          id: string;
          idempotency_key: string;
          institute_id: string;
          notes: string | null;
          payment_code: string;
          payment_date: string;
          payment_details: NonNullable<Json>;
          payment_method: string;
          recorded_at: string;
          recorded_by: string;
          status: string;
          transaction_reference: string | null;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          branch_id: string;
          fee_agreement_id: string;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          notes?: string | null;
          payment_code: string;
          payment_date: string;
          payment_details?: NonNullable<Json>;
          payment_method: string;
          recorded_at?: string;
          recorded_by: string;
          status?: string;
          transaction_reference?: string | null;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Update: {
          amount?: number;
          branch_id?: string;
          fee_agreement_id?: string;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          notes?: string | null;
          payment_code?: string;
          payment_date?: string;
          payment_details?: NonNullable<Json>;
          payment_method?: string;
          recorded_at?: string;
          recorded_by?: string;
          status?: string;
          transaction_reference?: string | null;
          void_reason?: string | null;
          voided_at?: string | null;
          voided_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_payments_agreement";
            columns: ["institute_id", "fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payments_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payments_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_fee_payments_recorded_by";
            columns: ["institute_id", "recorded_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_payments_voided_by";
            columns: ["institute_id", "voided_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_fee_receipts: {
        Row: {
          created_at: string;
          file_id: string | null;
          id: string;
          institute_id: string;
          issued_at: string;
          issued_by: string;
          payment_id: string;
          receipt_data: NonNullable<Json>;
          receipt_number: string;
          void_reason: string | null;
          voided_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          file_id?: string | null;
          id?: string;
          institute_id: string;
          issued_at?: string;
          issued_by: string;
          payment_id: string;
          receipt_data: NonNullable<Json>;
          receipt_number: string;
          void_reason?: string | null;
          voided_at?: string | null;
        };
        Update: {
          created_at?: string;
          file_id?: string | null;
          id?: string;
          institute_id?: string;
          issued_at?: string;
          issued_by?: string;
          payment_id?: string;
          receipt_data?: NonNullable<Json>;
          receipt_number?: string;
          void_reason?: string | null;
          voided_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_receipts_file";
            columns: ["institute_id", "file_id"];
            isOneToOne: false;
            referencedRelation: "shared_files";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_receipts_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_fee_receipts_issued_by";
            columns: ["institute_id", "issued_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_receipts_payment";
            columns: ["institute_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_payments";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_fee_refunds: {
        Row: {
          amount: number;
          branch_id: string;
          created_at: string;
          fee_agreement_id: string;
          id: string;
          idempotency_key: string;
          institute_id: string;
          payment_id: string;
          reason: string;
          recorded_by: string;
          refund_code: string;
          refund_date: string;
          refund_method: string;
          transaction_reference: string | null;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          branch_id: string;
          created_at?: string;
          fee_agreement_id: string;
          id?: string;
          idempotency_key: string;
          institute_id: string;
          payment_id: string;
          reason: string;
          recorded_by: string;
          refund_code: string;
          refund_date?: string;
          refund_method: string;
          transaction_reference?: string | null;
        };
        Update: {
          amount?: number;
          branch_id?: string;
          created_at?: string;
          fee_agreement_id?: string;
          id?: string;
          idempotency_key?: string;
          institute_id?: string;
          payment_id?: string;
          reason?: string;
          recorded_by?: string;
          refund_code?: string;
          refund_date?: string;
          refund_method?: string;
          transaction_reference?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_fee_refunds_agreement";
            columns: ["institute_id", "fee_agreement_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_agreements";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_refunds_branch";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_refunds_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_student_fee_refunds_payment";
            columns: ["institute_id", "payment_id"];
            isOneToOne: false;
            referencedRelation: "student_fee_payments";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_fee_refunds_recorded_by";
            columns: ["institute_id", "recorded_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      student_id_cards: {
        Row: {
          card_token: string;
          id: string;
          institute_id: string;
          issued_at: string;
          issued_by: string;
          revocation_reason: string | null;
          revoked_at: string | null;
          revoked_by: string | null;
          source: string;
          status: string;
          student_id: string;
        };
        ComputedFields: never;
        Insert: {
          card_token: string;
          id?: string;
          institute_id: string;
          issued_at?: string;
          issued_by: string;
          revocation_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          source: string;
          status?: string;
          student_id: string;
        };
        Update: {
          card_token?: string;
          id?: string;
          institute_id?: string;
          issued_at?: string;
          issued_by?: string;
          revocation_reason?: string | null;
          revoked_at?: string | null;
          revoked_by?: string | null;
          source?: string;
          status?: string;
          student_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_student_id_cards_issuer";
            columns: ["institute_id", "issued_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_id_cards_revoker";
            columns: ["institute_id", "revoked_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_student_id_cards_student";
            columns: ["institute_id", "student_id"];
            isOneToOne: false;
            referencedRelation: "students";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      students: {
        Row: {
          address: string | null;
          auth_id: string | null;
          blood_group: string | null;
          city: string | null;
          created_at: string;
          created_by: string | null;
          date_of_birth: string | null;
          education_details: NonNullable<Json>;
          email: string | null;
          first_name: string;
          gender: string | null;
          guardian_details: NonNullable<Json>;
          id: string;
          institute_id: string;
          last_name: string | null;
          notes: string | null;
          notification_preferences: NonNullable<Json>;
          phone: string | null;
          photo_url: string | null;
          postal_code: string | null;
          state: string | null;
          status: string;
          student_code: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          address?: string | null;
          auth_id?: string | null;
          blood_group?: string | null;
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          education_details?: NonNullable<Json>;
          email?: string | null;
          first_name: string;
          gender?: string | null;
          guardian_details?: NonNullable<Json>;
          id?: string;
          institute_id: string;
          last_name?: string | null;
          notes?: string | null;
          notification_preferences?: NonNullable<Json>;
          phone?: string | null;
          photo_url?: string | null;
          postal_code?: string | null;
          state?: string | null;
          status?: string;
          student_code: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          auth_id?: string | null;
          blood_group?: string | null;
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          education_details?: NonNullable<Json>;
          email?: string | null;
          first_name?: string;
          gender?: string | null;
          guardian_details?: NonNullable<Json>;
          id?: string;
          institute_id?: string;
          last_name?: string | null;
          notes?: string | null;
          notification_preferences?: NonNullable<Json>;
          phone?: string | null;
          photo_url?: string | null;
          postal_code?: string | null;
          state?: string | null;
          status?: string;
          student_code?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_students_created_by";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_students_institute";
            columns: ["institute_id"];
            isOneToOne: false;
            referencedRelation: "institutes";
            referencedColumns: ["id"];
          },
        ];
      };
      website_assets: {
        Row: {
          alt_text: string;
          asset_type: string;
          created_at: string;
          created_by: string;
          file_id: string;
          id: string;
          institute_id: string;
          revoked_at: string | null;
          status: string;
          updated_at: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          alt_text?: string;
          asset_type: string;
          created_at?: string;
          created_by: string;
          file_id: string;
          id?: string;
          institute_id: string;
          revoked_at?: string | null;
          status?: string;
          updated_at?: string;
          website_id: string;
        };
        Update: {
          alt_text?: string;
          asset_type?: string;
          created_at?: string;
          created_by?: string;
          file_id?: string;
          id?: string;
          institute_id?: string;
          revoked_at?: string | null;
          status?: string;
          updated_at?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "website_assets_actor_fk";
            columns: ["institute_id", "created_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_assets_file_fk";
            columns: ["institute_id", "file_id"];
            isOneToOne: false;
            referencedRelation: "shared_files";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_assets_website_fk";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_branches: {
        Row: {
          branch_id: string;
          cover_asset_id: string | null;
          created_at: string;
          description: string;
          display_order: number;
          id: string;
          institute_id: string;
          is_visible: boolean;
          maps_url: string | null;
          opening_hours: NonNullable<Json>;
          public_email: string | null;
          public_phone: string | null;
          updated_at: string;
          website_id: string;
          whatsapp_number: string | null;
        };
        ComputedFields: never;
        Insert: {
          branch_id: string;
          cover_asset_id?: string | null;
          created_at?: string;
          description?: string;
          display_order?: number;
          id?: string;
          institute_id: string;
          is_visible?: boolean;
          maps_url?: string | null;
          opening_hours?: NonNullable<Json>;
          public_email?: string | null;
          public_phone?: string | null;
          updated_at?: string;
          website_id: string;
          whatsapp_number?: string | null;
        };
        Update: {
          branch_id?: string;
          cover_asset_id?: string | null;
          created_at?: string;
          description?: string;
          display_order?: number;
          id?: string;
          institute_id?: string;
          is_visible?: boolean;
          maps_url?: string | null;
          opening_hours?: NonNullable<Json>;
          public_email?: string | null;
          public_phone?: string | null;
          updated_at?: string;
          website_id?: string;
          whatsapp_number?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "website_branches_branch_fk";
            columns: ["institute_id", "branch_id"];
            isOneToOne: false;
            referencedRelation: "institute_branches";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_branches_cover_asset_fk";
            columns: ["institute_id", "website_id", "cover_asset_id"];
            isOneToOne: false;
            referencedRelation: "website_assets";
            referencedColumns: ["institute_id", "website_id", "id"];
          },
          {
            foreignKeyName: "website_branches_website_fk";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_content_revocations: {
        Row: {
          id: string;
          institute_id: string;
          reason: string;
          revoked_at: string;
          revoked_by: string;
          target_id: string;
          target_type: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          institute_id: string;
          reason: string;
          revoked_at?: string;
          revoked_by: string;
          target_id: string;
          target_type: string;
          website_id: string;
        };
        Update: {
          id?: string;
          institute_id?: string;
          reason?: string;
          revoked_at?: string;
          revoked_by?: string;
          target_id?: string;
          target_type?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "website_content_revocations_actor_fk";
            columns: ["institute_id", "revoked_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_content_revocations_website_fk";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_courses: {
        Row: {
          course_id: string;
          cover_asset_id: string | null;
          created_at: string;
          description: string;
          display_order: number;
          display_price: number | null;
          eligibility: string;
          highlights: NonNullable<Json>;
          id: string;
          institute_id: string;
          is_visible: boolean;
          price_display_mode: string;
          seo: NonNullable<Json>;
          short_description: string;
          slug: string;
          updated_at: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          cover_asset_id?: string | null;
          created_at?: string;
          description?: string;
          display_order?: number;
          display_price?: number | null;
          eligibility?: string;
          highlights?: NonNullable<Json>;
          id?: string;
          institute_id: string;
          is_visible?: boolean;
          price_display_mode?: string;
          seo?: NonNullable<Json>;
          short_description?: string;
          slug: string;
          updated_at?: string;
          website_id: string;
        };
        Update: {
          course_id?: string;
          cover_asset_id?: string | null;
          created_at?: string;
          description?: string;
          display_order?: number;
          display_price?: number | null;
          eligibility?: string;
          highlights?: NonNullable<Json>;
          id?: string;
          institute_id?: string;
          is_visible?: boolean;
          price_display_mode?: string;
          seo?: NonNullable<Json>;
          short_description?: string;
          slug?: string;
          updated_at?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "website_courses_course_fk";
            columns: ["institute_id", "course_id"];
            isOneToOne: false;
            referencedRelation: "academic_courses";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_courses_cover_asset_fk";
            columns: ["institute_id", "website_id", "cover_asset_id"];
            isOneToOne: false;
            referencedRelation: "website_assets";
            referencedColumns: ["institute_id", "website_id", "id"];
          },
          {
            foreignKeyName: "website_courses_website_fk";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_domains: {
        Row: {
          created_at: string;
          error_code: string | null;
          hostname: string;
          id: string;
          is_primary: boolean;
          last_checked_at: string | null;
          ownership_verified_at: string | null;
          provider_cleanup_pending: boolean;
          provider_dns_instructions: NonNullable<Json>;
          provider_domain_id: string | null;
          provider_operation_id: string;
          provider_operation_pending: boolean;
          provider_verification: NonNullable<Json>;
          provider_verified_at: string | null;
          registrable_domain: string;
          routing_verified_at: string | null;
          ssl_ready_at: string | null;
          status: string;
          updated_at: string;
          verification_token: string | null;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          error_code?: string | null;
          hostname: string;
          id?: string;
          is_primary?: boolean;
          last_checked_at?: string | null;
          ownership_verified_at?: string | null;
          provider_cleanup_pending?: boolean;
          provider_dns_instructions?: NonNullable<Json>;
          provider_domain_id?: string | null;
          provider_operation_id?: string;
          provider_operation_pending?: boolean;
          provider_verification?: NonNullable<Json>;
          provider_verified_at?: string | null;
          registrable_domain: string;
          routing_verified_at?: string | null;
          ssl_ready_at?: string | null;
          status?: string;
          updated_at?: string;
          verification_token?: string | null;
          website_id: string;
        };
        Update: {
          created_at?: string;
          error_code?: string | null;
          hostname?: string;
          id?: string;
          is_primary?: boolean;
          last_checked_at?: string | null;
          ownership_verified_at?: string | null;
          provider_cleanup_pending?: boolean;
          provider_dns_instructions?: NonNullable<Json>;
          provider_domain_id?: string | null;
          provider_operation_id?: string;
          provider_operation_pending?: boolean;
          provider_verification?: NonNullable<Json>;
          provider_verified_at?: string | null;
          registrable_domain?: string;
          routing_verified_at?: string | null;
          ssl_ready_at?: string | null;
          status?: string;
          updated_at?: string;
          verification_token?: string | null;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "website_domains_website_id_fkey";
            columns: ["website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["id"];
          },
        ];
      };
      website_faculty: {
        Row: {
          biography: string;
          consent_confirmed_at: string | null;
          consent_confirmed_by: string | null;
          consent_withdrawn_at: string | null;
          created_at: string;
          designation: string;
          display_name: string;
          display_order: number;
          experience_years: number | null;
          id: string;
          institute_id: string;
          is_visible: boolean;
          photo_asset_id: string | null;
          professor_id: string;
          qualification: string;
          removed_at: string | null;
          specializations: NonNullable<Json>;
          updated_at: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          biography?: string;
          consent_confirmed_at?: string | null;
          consent_confirmed_by?: string | null;
          consent_withdrawn_at?: string | null;
          created_at?: string;
          designation?: string;
          display_name: string;
          display_order?: number;
          experience_years?: number | null;
          id?: string;
          institute_id: string;
          is_visible?: boolean;
          photo_asset_id?: string | null;
          professor_id: string;
          qualification?: string;
          removed_at?: string | null;
          specializations?: NonNullable<Json>;
          updated_at?: string;
          website_id: string;
        };
        Update: {
          biography?: string;
          consent_confirmed_at?: string | null;
          consent_confirmed_by?: string | null;
          consent_withdrawn_at?: string | null;
          created_at?: string;
          designation?: string;
          display_name?: string;
          display_order?: number;
          experience_years?: number | null;
          id?: string;
          institute_id?: string;
          is_visible?: boolean;
          photo_asset_id?: string | null;
          professor_id?: string;
          qualification?: string;
          removed_at?: string | null;
          specializations?: NonNullable<Json>;
          updated_at?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "website_faculty_consent_actor_fk";
            columns: ["institute_id", "consent_confirmed_by"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_faculty_photo_asset_fk";
            columns: ["institute_id", "website_id", "photo_asset_id"];
            isOneToOne: false;
            referencedRelation: "website_assets";
            referencedColumns: ["institute_id", "website_id", "id"];
          },
          {
            foreignKeyName: "website_faculty_professor_fk";
            columns: ["institute_id", "professor_id"];
            isOneToOne: false;
            referencedRelation: "institute_professors";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "website_faculty_website_fk";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_preview_sessions: {
        Row: {
          created_at: string;
          credential_hash: string | null;
          crm_auth_session_id: string;
          id: string;
          institute_id: string;
          member_id: string;
          preview_expires_at: string | null;
          revoked_at: string | null;
          ticket_consumed_at: string | null;
          ticket_expires_at: string;
          ticket_hash: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          credential_hash?: string | null;
          crm_auth_session_id: string;
          id?: string;
          institute_id: string;
          member_id: string;
          preview_expires_at?: string | null;
          revoked_at?: string | null;
          ticket_consumed_at?: string | null;
          ticket_expires_at: string;
          ticket_hash: string;
          website_id: string;
        };
        Update: {
          created_at?: string;
          credential_hash?: string | null;
          crm_auth_session_id?: string;
          id?: string;
          institute_id?: string;
          member_id?: string;
          preview_expires_at?: string | null;
          revoked_at?: string | null;
          ticket_consumed_at?: string | null;
          ticket_expires_at?: string;
          ticket_hash?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_website_preview_sessions_crm_session";
            columns: ["crm_auth_session_id"];
            isOneToOne: false;
            referencedRelation: "institute_auth_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_website_preview_sessions_member";
            columns: ["institute_id", "member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_website_preview_sessions_website";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
      website_testimonial_consent_events: {
        Row: {
          action: string;
          actor_member_id: string;
          approved_content: Json | null;
          created_at: string;
          event_order: number;
          id: string;
          institute_id: string;
          reason: string | null;
          testimonial_id: string;
          website_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_member_id: string;
          approved_content?: Json | null;
          created_at?: string;
          event_order?: never;
          id?: string;
          institute_id: string;
          reason?: string | null;
          testimonial_id: string;
          website_id: string;
        };
        Update: {
          action?: string;
          actor_member_id?: string;
          approved_content?: Json | null;
          created_at?: string;
          event_order?: never;
          id?: string;
          institute_id?: string;
          reason?: string | null;
          testimonial_id?: string;
          website_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_website_testimonial_consent_actor";
            columns: ["institute_id", "actor_member_id"];
            isOneToOne: false;
            referencedRelation: "institute_members";
            referencedColumns: ["institute_id", "id"];
          },
          {
            foreignKeyName: "fk_website_testimonial_consent_website";
            columns: ["institute_id", "website_id"];
            isOneToOne: false;
            referencedRelation: "institute_websites";
            referencedColumns: ["institute_id", "id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_member_invitation_existing_account: {
        Args: { p_auth_id: string; p_token_hash: string };
        Returns: Json;
      };
      accept_member_invitation_new_account: {
        Args: { p_password_hash: string; p_token_hash: string };
        Returns: Json;
      };
      activate_academic_batch: {
        Args: { p_batch_id: string; p_institute_id: string };
        Returns: Json;
      };
      activate_academic_session: {
        Args: { p_institute_id: string; p_session_id: string };
        Returns: Json;
      };
      activate_institute_branch: {
        Args: { p_branch_id: string; p_institute_id: string };
        Returns: Json;
      };
      activate_owner_subscription: {
        Args: {
          p_agreed_price?: number;
          p_owner_auth_id: string;
          p_payment_confirmed: boolean;
          p_payment_reference: string;
          p_plan_version_id: string;
          p_starts_at?: string;
        };
        Returns: Json;
      };
      allocate_student_fee_payment: {
        Args: { p_allocations: Json; p_institute_id: string; p_payment_id: string };
        Returns: Json;
      };
      archive_academic_batch: {
        Args: { p_batch_id: string; p_institute_id: string };
        Returns: Json;
      };
      archive_academic_course: {
        Args: { p_course_id: string; p_institute_id: string };
        Returns: Json;
      };
      archive_academic_session: {
        Args: { p_institute_id: string; p_session_id: string };
        Returns: Json;
      };
      archive_academic_subject: {
        Args: { p_institute_id: string; p_subject_id: string };
        Returns: Json;
      };
      archive_institute_branch: {
        Args: { p_branch_id: string; p_institute_id: string; p_replacement_branch_id?: string };
        Returns: Json;
      };
      archive_institute_classroom: {
        Args: { p_classroom_id: string; p_institute_id: string };
        Returns: Json;
      };
      archive_institute_employee: {
        Args: { p_employee_id: string; p_institute_id: string };
        Returns: Json;
      };
      archive_institute_member: {
        Args: { p_institute_id: string; p_member_id: string };
        Returns: Json;
      };
      archive_institute_professor: {
        Args: { p_institute_id: string; p_professor_id: string };
        Returns: Json;
      };
      archive_institute_role: {
        Args: { p_institute_id: string; p_role_id: string };
        Returns: Json;
      };
      assign_academic_course_subject: {
        Args: {
          p_course_id: string;
          p_institute_id: string;
          p_sort_order?: number;
          p_subject_id: string;
        };
        Returns: Json;
      };
      assign_institute_member_role: {
        Args: { p_institute_id: string; p_member_id: string; p_role_id: string };
        Returns: Json;
      };
      assign_professor_subject: {
        Args: { p_institute_id: string; p_professor_id: string; p_subject_id: string };
        Returns: Json;
      };
      assign_student_to_batch: {
        Args: {
          p_batch_id: string;
          p_branch_id?: string;
          p_change_reason?: string;
          p_enrollment_id: string;
          p_institute_id: string;
          p_roll_number?: string;
          p_start_date?: string;
        };
        Returns: Json;
      };
      can_manage_communication_consent: {
        Args: { p_institute_id: string; p_student_id: string };
        Returns: boolean;
      };
      cancel_academic_batch: {
        Args: { p_batch_id: string; p_institute_id: string };
        Returns: Json;
      };
      cancel_owner_subscription: {
        Args: {
          p_cancel_scheduled_renewals?: boolean;
          p_reason: string;
          p_subscription_id: string;
        };
        Returns: Json;
      };
      cancel_professor_batch_assignment: {
        Args: { p_assignment_id: string; p_institute_id: string };
        Returns: Json;
      };
      claim_unreferenced_student_assignment_file: {
        Args: { p_file_id: string; p_institute_id: string };
        Returns: string;
      };
      complete_academic_batch: {
        Args: { p_batch_id: string; p_institute_id: string };
        Returns: Json;
      };
      complete_academic_session: {
        Args: { p_institute_id: string; p_session_id: string };
        Returns: Json;
      };
      complete_admission_draft: {
        Args: {
          p_confirm_price_change?: boolean;
          p_draft_id: string;
          p_expected_agreed_amount?: number;
          p_expected_base_amount?: number;
          p_expected_revision?: number;
          p_idempotency_key: string;
          p_institute_id: string;
        };
        Returns: Json;
      };
      complete_professor_batch_assignment: {
        Args: {
          p_assignment_id: string;
          p_end_date?: string;
          p_institute_id: string;
          p_set_end_date?: boolean;
        };
        Returns: Json;
      };
      configure_academic_exam_rankings: {
        Args: {
          p_enabled: boolean;
          p_exam_id: string;
          p_institute_id: string;
          p_scopes: string[];
          p_visibility: string;
        };
        Returns: Json;
      };
      configure_online_academic_exam: {
        Args: {
          p_answer_visibility: string;
          p_availability_ends_at: string;
          p_availability_starts_at: string;
          p_duration_minutes: number;
          p_exam_id: string;
          p_institute_id: string;
          p_max_attempts: number;
          p_purpose: string;
          p_result_visibility: string;
          p_shuffle_options: boolean;
          p_shuffle_questions: boolean;
        };
        Returns: Json;
      };
      confirm_student_fee_payment: {
        Args: { p_institute_id: string; p_payment_id: string };
        Returns: Json;
      };
      consume_website_preview_ticket: {
        Args: { p_credential_hash: string; p_ticket_hash: string };
        Returns: {
          created_at: string;
          credential_hash: string | null;
          crm_auth_session_id: string;
          id: string;
          institute_id: string;
          member_id: string;
          preview_expires_at: string | null;
          revoked_at: string | null;
          ticket_consumed_at: string | null;
          ticket_expires_at: string;
          ticket_hash: string;
          website_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "website_preview_sessions";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      create_academic_batch: {
        Args: {
          p_branch_id: string;
          p_capacity?: number;
          p_course_id: string;
          p_description?: string;
          p_end_date?: string;
          p_institute_id: string;
          p_name: string;
          p_session_id?: string;
          p_start_date?: string;
          p_status?: string;
        };
        Returns: Json;
      };
      create_academic_course: {
        Args: {
          p_base_fee: number;
          p_branch_availability_type?: string;
          p_branches?: Json;
          p_description?: string;
          p_duration_unit?: string;
          p_duration_value?: number;
          p_institute_id: string;
          p_name: string;
          p_subjects?: Json;
        };
        Returns: Json;
      };
      create_academic_session: {
        Args: { p_end_date: string; p_institute_id: string; p_name: string; p_start_date: string };
        Returns: Json;
      };
      create_academic_subject: {
        Args: { p_description?: string; p_institute_id: string; p_name: string };
        Returns: Json;
      };
      create_additional_institute: {
        Args: {
          p_address?: string;
          p_auth_id: string;
          p_branch_code?: string;
          p_branch_name?: string;
          p_city?: string;
          p_country_code?: string;
          p_currency?: string;
          p_description?: string;
          p_email?: string;
          p_enforce_entitlement?: boolean;
          p_gstin?: string;
          p_legal_name?: string;
          p_name: string;
          p_owner_first_name?: string;
          p_owner_last_name?: string;
          p_phone?: string;
          p_postal_code?: string;
          p_slug?: string;
          p_state?: string;
          p_timezone?: string;
        };
        Returns: Json;
      };
      create_admission_draft: {
        Args: {
          p_admission_date?: string;
          p_batch_id?: string;
          p_branch_id?: string;
          p_course_id?: string;
          p_current_step?: number;
          p_enquiry_id?: string;
          p_entry_type: string;
          p_expected_end_date?: string;
          p_fee_payload?: Json;
          p_idempotency_key?: string;
          p_institute_id: string;
          p_intended_payment_payload?: Json;
          p_notes?: string;
          p_roll_number?: string;
          p_session_id?: string;
          p_start_date?: string;
          p_student_id?: string;
          p_student_payload?: Json;
        };
        Returns: Json;
      };
      create_exam_publication_notifications: {
        Args: { p_exam_id: string; p_institute_id: string };
        Returns: Json;
      };
      create_external_student_achievement: {
        Args: {
          p_category: string;
          p_description: string | null;
          p_institute_id: string;
          p_marketing_description?: string | null;
          p_source_name: string;
          p_student_id: string | null;
          p_title: string;
          p_year: number;
        };
        Returns: Json;
      };
      create_institute_branch: {
        Args: {
          p_address?: string;
          p_city?: string;
          p_email?: string;
          p_institute_id: string;
          p_name: string;
          p_phone?: string;
          p_postal_code?: string;
          p_state?: string;
        };
        Returns: Json;
      };
      create_institute_classroom: {
        Args: {
          p_amenities?: Json;
          p_branch_id: string;
          p_capacity?: number;
          p_description?: string;
          p_institute_id: string;
          p_name: string;
        };
        Returns: Json;
      };
      create_institute_employee: {
        Args: {
          p_address?: string;
          p_avatar_url?: string;
          p_branch_access_type?: string;
          p_branch_ids?: string[];
          p_date_of_birth?: string;
          p_designation: string;
          p_email?: string;
          p_employment_type: string;
          p_first_name?: string;
          p_gender?: string;
          p_institute_id: string;
          p_joining_date?: string;
          p_last_name?: string;
          p_leaving_date?: string;
          p_member_id?: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_role_ids?: string[];
        };
        Returns: Json;
      };
      create_institute_member: {
        Args: {
          p_address?: string;
          p_avatar_url?: string;
          p_branch_access_type?: string;
          p_branch_ids?: string[];
          p_date_of_birth?: string;
          p_email?: string;
          p_first_name: string;
          p_gender?: string;
          p_institute_id: string;
          p_last_name?: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_role_ids?: string[];
        };
        Returns: Json;
      };
      create_institute_member_invitation: {
        Args: {
          p_email?: string;
          p_expires_at?: string;
          p_institute_id: string;
          p_member_id: string;
          p_token_hash?: string;
        };
        Returns: Json;
      };
      create_institute_professor: {
        Args: {
          p_address?: string;
          p_avatar_url?: string;
          p_bio?: string;
          p_branch_access_type?: string;
          p_branch_ids?: string[];
          p_date_of_birth?: string;
          p_email?: string;
          p_first_name?: string;
          p_gender?: string;
          p_institute_id: string;
          p_last_name?: string;
          p_member_id?: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_qualifications?: string;
          p_role_ids?: string[];
          p_teaching_experience_months?: number;
        };
        Returns: Json;
      };
      create_institute_role: {
        Args: {
          p_description?: string;
          p_institute_id: string;
          p_name: string;
          p_permission_ids?: string[];
        };
        Returns: Json;
      };
      create_platform_account: {
        Args: {
          p_activation_expires_at: string;
          p_activation_token_hash: string;
          p_actor_auth_id?: string;
          p_email: string;
          p_first_name: string;
          p_last_name: string;
          p_phone: string;
          p_role_ids: string[];
        };
        Returns: Json;
      };
      create_platform_plan_version: {
        Args: {
          p_billing_interval: string;
          p_currency: string;
          p_effective_from: string;
          p_entitlements?: Json;
          p_plan_id: string;
          p_price: number;
          p_trial_days: number;
        };
        Returns: Json;
      };
      create_professor_batch_assignment: {
        Args: {
          p_batch_id: string;
          p_end_date?: string;
          p_institute_id: string;
          p_professor_id: string;
          p_start_date: string;
          p_status?: string;
          p_subject_id?: string;
        };
        Returns: Json;
      };
      create_student_admission: {
        Args: {
          p_additional_charges?: Json;
          p_admission_date?: string;
          p_batch_id?: string;
          p_branch_id: string;
          p_course_id: string;
          p_discount_type?: string;
          p_discount_value?: number;
          p_enquiry_id?: string;
          p_expected_end_date?: string;
          p_idempotency_key?: string;
          p_installments?: Json;
          p_institute_id: string;
          p_notes?: string;
          p_roll_number?: string;
          p_scholarship_amount?: number;
          p_session_id?: string;
          p_start_date?: string;
          p_student?: Json;
          p_student_id?: string;
        };
        Returns: Json;
      };
      create_student_document: {
        Args: {
          p_checksum: string;
          p_description?: string;
          p_document_type: string;
          p_institute_id: string;
          p_mime_type: string;
          p_name: string;
          p_original_filename: string;
          p_size_bytes: number;
          p_storage_key: string;
          p_storage_provider: string;
          p_student_id: string;
        };
        Returns: {
          created_at: string;
          description: string | null;
          document_type: string;
          file_id: string;
          id: string;
          institute_id: string;
          name: string;
          student_id: string;
          updated_at: string;
          uploaded_by: string;
          verification_status: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "student_documents";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_student_enquiry: {
        Args: {
          p_assigned_member_id?: string;
          p_branch_id?: string;
          p_course_ids?: string[];
          p_email?: string;
          p_guardian_name?: string;
          p_guardian_phone?: string;
          p_institute_id: string;
          p_message?: string;
          p_phone?: string;
          p_source?: string;
          p_source_details?: Json;
          p_student_name: string;
        };
        Returns: {
          assigned_member_id: string | null;
          branch_id: string | null;
          contact_consent_at: string | null;
          converted_at: string | null;
          created_at: string;
          created_by: string | null;
          email: string | null;
          enquiry_code: string;
          guardian_name: string | null;
          guardian_phone: string | null;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          lost_reason: string | null;
          message: string | null;
          phone: string | null;
          privacy_acknowledged_at: string | null;
          privacy_policy_reference: string | null;
          source: string;
          source_details: NonNullable<Json>;
          status: string;
          student_id: string | null;
          student_name: string;
          updated_at: string;
          website_attribution: Json | null;
          website_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "student_enquiries";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_student_enquiry_followup: {
        Args: {
          p_completed_at?: string;
          p_enquiry_id: string;
          p_followup_at?: string;
          p_institute_id: string;
          p_interaction_type: string;
          p_member_id: string;
          p_notes?: string;
          p_outcome?: string;
          p_status?: string;
        };
        Returns: {
          completed_at: string | null;
          created_at: string;
          enquiry_id: string;
          followup_at: string | null;
          id: string;
          institute_id: string;
          interaction_type: string;
          member_id: string;
          notes: string | null;
          outcome: string | null;
          status: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "student_enquiry_followups";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_student_profile: {
        Args: {
          p_address?: string;
          p_blood_group?: string;
          p_city?: string;
          p_date_of_birth?: string;
          p_education_details?: Json;
          p_email?: string;
          p_first_name: string;
          p_gender?: string;
          p_guardian_details?: Json;
          p_institute_id: string;
          p_last_name?: string;
          p_notes?: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_photo_url?: string;
          p_postal_code?: string;
          p_state?: string;
        };
        Returns: {
          address: string | null;
          auth_id: string | null;
          blood_group: string | null;
          city: string | null;
          created_at: string;
          created_by: string | null;
          date_of_birth: string | null;
          education_details: NonNullable<Json>;
          email: string | null;
          first_name: string;
          gender: string | null;
          guardian_details: NonNullable<Json>;
          id: string;
          institute_id: string;
          last_name: string | null;
          notes: string | null;
          notification_preferences: NonNullable<Json>;
          phone: string | null;
          photo_url: string | null;
          postal_code: string | null;
          state: string | null;
          status: string;
          student_code: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "students";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      deactivate_academic_course: {
        Args: { p_course_id: string; p_institute_id: string };
        Returns: Json;
      };
      deactivate_academic_subject: {
        Args: { p_institute_id: string; p_subject_id: string };
        Returns: Json;
      };
      deactivate_institute_branch: {
        Args: { p_branch_id: string; p_institute_id: string; p_replacement_branch_id?: string };
        Returns: Json;
      };
      deactivate_institute_classroom: {
        Args: { p_classroom_id: string; p_institute_id: string };
        Returns: Json;
      };
      deactivate_institute_employee: {
        Args: { p_employee_id: string; p_institute_id: string };
        Returns: Json;
      };
      deactivate_institute_member: {
        Args: { p_institute_id: string; p_member_id: string };
        Returns: Json;
      };
      deactivate_institute_professor: {
        Args: { p_institute_id: string; p_professor_id: string };
        Returns: Json;
      };
      deactivate_professor_batch_assignment: {
        Args: { p_assignment_id: string; p_institute_id: string };
        Returns: Json;
      };
      delete_subscription_override: {
        Args: { p_feature_id: string; p_reason: string; p_subscription_id: string };
        Returns: undefined;
      };
      discard_admission_draft: {
        Args: {
          p_draft_id: string;
          p_expected_revision?: number;
          p_institute_id: string;
          p_reason?: string;
        };
        Returns: {
          admission_date: string | null;
          batch_id: string | null;
          branch_id: string | null;
          completed_at: string | null;
          completed_by: string | null;
          completed_enrollment_id: string | null;
          completed_fee_agreement_id: string | null;
          completed_student_id: string | null;
          completion_idempotency_key: string | null;
          course_id: string | null;
          created_at: string;
          created_by: string;
          current_step: number;
          discard_reason: string | null;
          discarded_at: string | null;
          discarded_by: string | null;
          enquiry_id: string | null;
          entry_type: string;
          expected_end_date: string | null;
          fee_payload: NonNullable<Json>;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          intended_payment_payload: NonNullable<Json>;
          notes: string | null;
          observed_base_amount: number | null;
          revision: number;
          roll_number: string | null;
          session_id: string | null;
          start_date: string | null;
          status: string;
          student_id: string | null;
          student_payload: NonNullable<Json>;
          updated_at: string;
          updated_by: string;
        };
        SetofOptions: {
          from: "*";
          to: "admission_drafts";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      disconnect_website_domain: {
        Args: { p_actor_member_id: string; p_domain_id: string; p_website_id: string };
        Returns: {
          created_at: string;
          error_code: string | null;
          hostname: string;
          id: string;
          is_primary: boolean;
          last_checked_at: string | null;
          ownership_verified_at: string | null;
          provider_cleanup_pending: boolean;
          provider_dns_instructions: NonNullable<Json>;
          provider_domain_id: string | null;
          provider_operation_id: string;
          provider_operation_pending: boolean;
          provider_verification: NonNullable<Json>;
          provider_verified_at: string | null;
          registrable_domain: string;
          routing_verified_at: string | null;
          ssl_ready_at: string | null;
          status: string;
          updated_at: string;
          verification_token: string | null;
          website_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "website_domains";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      finalize_academic_exam_rankings: {
        Args: { p_exam_id: string; p_institute_id: string; p_reason?: string };
        Returns: Json;
      };
      finalize_expired_competitive_attempts: { Args: Record<PropertyKey, never>; Returns: Json };
      finalize_expired_student_practice_attempts: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      generate_academic_lectures: {
        Args: { p_institute_id: string; p_timetable_id: string };
        Returns: Json;
      };
      generate_student_achievements: {
        Args: { p_exam_id: string; p_institute_id: string };
        Returns: Json;
      };
      get_academic_attendance_summary: {
        Args: {
          p_batch_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_academic_daily_attendance_summary: {
        Args: {
          p_batch_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_batch_academic_performance: {
        Args: {
          p_batch_id: string;
          p_exam_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_course_academic_performance: {
        Args: {
          p_course_id: string;
          p_from_date?: string;
          p_institute_id: string;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_institute_academic_overview: {
        Args: {
          p_branch_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_institute_entitlement_snapshot: { Args: { p_institute_id: string }; Returns: Json };
      get_institute_entitlement_snapshot_internal: {
        Args: { p_institute_id: string };
        Returns: Json;
      };
      get_my_institute_onboarding_counts: { Args: Record<PropertyKey, never>; Returns: Json };
      get_public_student_achievements: {
        Args: {
          p_exam_id?: string;
          p_featured_only?: boolean;
          p_institute_identifier: string;
          p_limit?: number;
          p_offset?: number;
        };
        Returns: Json;
      };
      get_student_academic_attendance_history: {
        Args: {
          p_attendance_type?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_student_id: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_student_academic_performance: {
        Args: {
          p_batch_id?: string;
          p_course_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_student_id: string;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_student_lecture_attendance_history: {
        Args: {
          p_from_date?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_student_id: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      get_subject_academic_performance: {
        Args: {
          p_batch_id?: string;
          p_course_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_subject_id: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      inspect_institute_member_invitation: { Args: { p_token_hash: string }; Returns: Json };
      list_academic_attendance_roster: {
        Args: { p_attendance_session_id: string; p_institute_id: string };
        Returns: Json;
      };
      list_academic_attendance_sessions: {
        Args: {
          p_batch_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_status?: string;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      list_academic_attendance_sessions_v2: {
        Args: {
          p_attendance_type?: string;
          p_batch_id?: string;
          p_from_date?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_status?: string;
          p_subject_id?: string;
          p_to_date?: string;
        };
        Returns: Json;
      };
      list_academic_batch_summaries: {
        Args: {
          p_batch_ids?: string[];
          p_branch_id?: string;
          p_course_id?: string;
          p_institute_id: string;
        };
        Returns: Json;
      };
      list_academic_branch_summaries: {
        Args: {
          p_branch_ids?: string[];
          p_include_assignment_scope?: boolean;
          p_institute_id: string;
        };
        Returns: Json;
      };
      list_academic_course_summaries: {
        Args: { p_course_ids?: string[]; p_institute_id: string };
        Returns: Json;
      };
      list_academic_exam_eligibility: {
        Args: { p_exam_id: string; p_institute_id: string; p_limit?: number; p_offset?: number };
        Returns: Json;
      };
      list_academic_professor_summaries: {
        Args: { p_institute_id: string; p_professor_ids?: string[] };
        Returns: Json;
      };
      list_academic_session_summaries: {
        Args: { p_institute_id: string; p_session_ids?: string[] };
        Returns: Json;
      };
      list_academic_subject_summaries: {
        Args: { p_institute_id: string; p_subject_ids?: string[] };
        Returns: Json;
      };
      list_admission_drafts: {
        Args: {
          p_branch_id?: string;
          p_course_id?: string;
          p_created_by?: string;
          p_current_step?: number;
          p_enquiry_id?: string;
          p_entry_type?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
          p_session_id?: string;
          p_status?: string;
          p_student_id?: string;
        };
        Returns: {
          id: string;
          total_count: number;
        }[];
      };
      list_filtered_academic_course_ids: {
        Args: {
          p_branch_availability_type?: string;
          p_branch_id?: string;
          p_include_archived?: boolean;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_search?: string;
          p_status?: string;
          p_subject_id?: string;
        };
        Returns: {
          id: string;
          total_count: number;
        }[];
      };
      list_filtered_institute_employee_ids: {
        Args: {
          p_branch_id?: string;
          p_employment_type?: string;
          p_include_archived?: boolean;
          p_institute_id: string;
          p_is_professor?: boolean;
          p_joining_date_from?: string;
          p_joining_date_to?: string;
          p_limit?: number;
          p_member_id?: string;
          p_offset?: number;
          p_search?: string;
          p_status?: string;
        };
        Returns: {
          id: string;
          total_count: number;
        }[];
      };
      list_filtered_institute_member_ids: {
        Args: {
          p_branch_access_type?: string;
          p_branch_id?: string;
          p_has_auth?: boolean;
          p_include_archived?: boolean;
          p_institute_id: string;
          p_invitation_status?: string;
          p_limit?: number;
          p_offset?: number;
          p_role_id?: string;
          p_search?: string;
          p_status?: string;
        };
        Returns: {
          id: string;
          total_count: number;
        }[];
      };
      list_filtered_institute_professor_ids: {
        Args: {
          p_branch_id?: string;
          p_include_archived?: boolean;
          p_institute_id: string;
          p_is_employee?: boolean;
          p_limit?: number;
          p_member_id?: string;
          p_min_experience_months?: number;
          p_offset?: number;
          p_search?: string;
          p_status?: string;
        };
        Returns: {
          id: string;
          total_count: number;
        }[];
      };
      list_institute_attendance_visits: {
        Args: {
          p_attendance_date?: string;
          p_branch_id?: string;
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_open_only?: boolean;
          p_student_id?: string;
        };
        Returns: Json;
      };
      list_student_academic_assignments: {
        Args: {
          p_institute_id: string;
          p_limit?: number;
          p_offset?: number;
          p_status?: string;
          p_student_id: string;
        };
        Returns: Json;
      };
      list_student_academic_materials: {
        Args: { p_institute_id: string; p_limit?: number; p_offset?: number; p_student_id: string };
        Returns: Json;
      };
      list_website_eligible_achievements: {
        Args: { p_limit?: number; p_offset?: number; p_website_id: string };
        Returns: Json;
      };
      manage_academic_assignment: {
        Args: {
          p_action: string;
          p_assignment_id?: string;
          p_institute_id: string;
          p_payload?: Json;
        };
        Returns: Json;
      };
      manage_academic_assignment_submission: {
        Args: {
          p_action: string;
          p_assignment_id: string;
          p_enrollment_id?: string;
          p_institute_id: string;
          p_payload?: Json;
          p_submission_id?: string;
        };
        Returns: Json;
      };
      manage_academic_exam: {
        Args: { p_action: string; p_exam_id?: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      manage_academic_exam_results: {
        Args: { p_action: string; p_exam_id: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      manage_academic_exam_reward: {
        Args: {
          p_action: string;
          p_exam_id: string;
          p_institute_id: string;
          p_payload?: Json;
          p_reward_id?: string;
        };
        Returns: Json;
      };
      manage_academic_exam_reward_award: {
        Args: { p_action: string; p_award_id: string; p_institute_id: string; p_reason?: string };
        Returns: Json;
      };
      manage_academic_holiday: {
        Args: { p_action: string; p_holiday_id?: string; p_institute_id: string; p_payload?: Json };
        Returns: {
          branch_id: string | null;
          created_at: string;
          created_by: string;
          description: string | null;
          end_date: string;
          id: string;
          institute_id: string;
          name: string;
          start_date: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "academic_holidays";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      manage_academic_lecture: {
        Args: { p_action: string; p_institute_id: string; p_lecture_id?: string; p_payload?: Json };
        Returns: {
          batch_id: string;
          cancellation_reason: string | null;
          classroom_id: string | null;
          created_at: string;
          ends_at: string;
          id: string;
          institute_id: string;
          notes: string | null;
          original_local_date: string | null;
          original_starts_at: string | null;
          professor_id: string;
          starts_at: string;
          status: string;
          subject_id: string | null;
          timetable_id: string | null;
          title: string | null;
          topic: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "academic_lectures";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      manage_academic_lecture_attendance: {
        Args: { p_action: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      manage_academic_material: {
        Args: {
          p_action: string;
          p_institute_id: string;
          p_material_id?: string;
          p_payload?: Json;
        };
        Returns: Json;
      };
      manage_academic_timetable: {
        Args: {
          p_action: string;
          p_institute_id: string;
          p_payload?: Json;
          p_timetable_id?: string;
        };
        Returns: {
          batch_id: string;
          classroom_id: string | null;
          created_at: string;
          created_by: string;
          day_of_week: number;
          effective_from: string;
          effective_until: string | null;
          end_time: string;
          id: string;
          institute_id: string;
          professor_id: string;
          start_time: string;
          status: string;
          subject_id: string | null;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "academic_timetables";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      manage_institute_attendance_visit: {
        Args: { p_action: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      manage_institute_attendance_visit_pre_daily: {
        Args: { p_action: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      manage_student_achievement: {
        Args: {
          p_achievement_id: string;
          p_action: string;
          p_institute_id: string;
          p_payload?: Json;
        };
        Returns: Json;
      };
      manage_student_id_cards: {
        Args: { p_action: string; p_institute_id: string; p_payload?: Json };
        Returns: Json;
      };
      mutate_website_testimonial: {
        Args: {
          p_action: string;
          p_expected_revision: number;
          p_payload?: Json;
          p_testimonial_id: string;
          p_website_id: string;
        };
        Returns: Json;
      };
      publish_external_student_achievement: {
        Args: { p_achievement_id: string; p_institute_id: string; p_payload: Json };
        Returns: Json;
      };
      publish_online_academic_exam: {
        Args: { p_exam_id: string; p_institute_id: string };
        Returns: Json;
      };
      publish_platform_plan_version: {
        Args: { p_plan_id: string; p_retire_previous?: boolean; p_version_id: string };
        Returns: Json;
      };
      publish_website: {
        Args: {
          p_actor_member_id: string;
          p_expected_draft_revision: number;
          p_snapshot: Json;
          p_website_id: string;
        };
        Returns: Json;
      };
      reactivate_academic_course: {
        Args: { p_course_id: string; p_institute_id: string };
        Returns: Json;
      };
      reactivate_academic_subject: {
        Args: { p_institute_id: string; p_subject_id: string };
        Returns: Json;
      };
      reactivate_institute_classroom: {
        Args: { p_classroom_id: string; p_institute_id: string };
        Returns: Json;
      };
      reactivate_institute_employee: {
        Args: { p_employee_id: string; p_institute_id: string };
        Returns: Json;
      };
      reactivate_institute_member: {
        Args: { p_institute_id: string; p_member_id: string };
        Returns: Json;
      };
      reactivate_institute_professor: {
        Args: { p_institute_id: string; p_professor_id: string };
        Returns: Json;
      };
      reactivate_professor_batch_assignment: {
        Args: { p_assignment_id: string; p_institute_id: string };
        Returns: Json;
      };
      record_guardian_achievement_consent: {
        Args: {
          p_achievement_id: string;
          p_document_id: string;
          p_fields: string[];
          p_guardian_name: string;
          p_relationship: string;
        };
        Returns: Json;
      };
      record_institute_expense: {
        Args: {
          p_amount: number;
          p_branch_id: string;
          p_category: string;
          p_description: string;
          p_expense_date: string;
          p_file_id: string;
          p_idempotency_key: string;
          p_institute_id: string;
          p_paid_to: string;
          p_payment_method: string;
          p_title: string;
          p_transaction_reference: string;
        };
        Returns: {
          amount: number;
          branch_id: string | null;
          category: string;
          created_at: string;
          description: string | null;
          expense_code: string;
          expense_date: string;
          file_id: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          paid_to: string | null;
          payment_method: string;
          recorded_by: string;
          title: string;
          transaction_reference: string | null;
          updated_at: string;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "institute_expenses";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      record_student_achievement_consent: {
        Args: { p_achievement_id: string; p_fields: string[] };
        Returns: Json;
      };
      record_student_fee_adjustment: {
        Args: {
          p_adjustment_type: string;
          p_amount: number;
          p_direction: string;
          p_effective_date?: string;
          p_fee_agreement_id: string;
          p_idempotency_key?: string;
          p_installments?: Json;
          p_institute_id: string;
          p_reason: string;
          p_reverses_adjustment_id?: string;
        };
        Returns: Json;
      };
      record_student_fee_payment: {
        Args: {
          p_amount: number;
          p_branch_id: string;
          p_fee_agreement_id: string;
          p_idempotency_key?: string;
          p_institute_id: string;
          p_notes?: string;
          p_payment_date?: string;
          p_payment_details?: Json;
          p_payment_method: string;
          p_status?: string;
          p_transaction_reference?: string;
        };
        Returns: Json;
      };
      record_student_fee_refund: {
        Args: {
          p_amount: number;
          p_branch_id: string;
          p_idempotency_key?: string;
          p_institute_id: string;
          p_payment_id: string;
          p_reason?: string;
          p_refund_date?: string;
          p_refund_method: string;
          p_transaction_reference?: string;
        };
        Returns: Json;
      };
      register_institute: {
        Args: {
          p_activation_expires_at: string;
          p_activation_token_hash: string;
          p_city: string;
          p_email: string;
          p_first_name: string;
          p_institute_name: string;
          p_last_name: string;
          p_phone: string;
          p_state: string;
        };
        Returns: Json;
      };
      register_website_domain: {
        Args: {
          p_actor_member_id: string;
          p_hostname: string;
          p_registrable_domain: string;
          p_token: string;
          p_website_id: string;
        };
        Returns: {
          created_at: string;
          error_code: string | null;
          hostname: string;
          id: string;
          is_primary: boolean;
          last_checked_at: string | null;
          ownership_verified_at: string | null;
          provider_cleanup_pending: boolean;
          provider_dns_instructions: NonNullable<Json>;
          provider_domain_id: string | null;
          provider_operation_id: string;
          provider_operation_pending: boolean;
          provider_verification: NonNullable<Json>;
          provider_verified_at: string | null;
          registrable_domain: string;
          routing_verified_at: string | null;
          ssl_ready_at: string | null;
          status: string;
          updated_at: string;
          verification_token: string | null;
          website_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "website_domains";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      remove_academic_course_subject: {
        Args: { p_course_id: string; p_institute_id: string; p_subject_id: string };
        Returns: undefined;
      };
      remove_professor_subject: {
        Args: { p_institute_id: string; p_professor_id: string; p_subject_id: string };
        Returns: undefined;
      };
      remove_website_asset: {
        Args: { p_asset_id: string; p_mode: string; p_website_id: string };
        Returns: Json;
      };
      remove_website_profile: {
        Args: {
          p_expected_revision: number;
          p_profile_id: string;
          p_profile_type: string;
          p_website_id: string;
        };
        Returns: Json;
      };
      renew_owner_subscription: {
        Args: {
          p_agreed_price?: number;
          p_payment_confirmed?: boolean;
          p_payment_reference?: string;
          p_plan_version_id?: string;
          p_subscription_id: string;
        };
        Returns: Json;
      };
      reorder_academic_course_subjects: {
        Args: { p_course_id: string; p_institute_id: string; p_subjects: Json };
        Returns: undefined;
      };
      reschedule_student_fee_installments: {
        Args: {
          p_fee_agreement_id: string;
          p_installments: Json;
          p_institute_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      resend_institute_member_invitation: {
        Args: {
          p_cooldown_seconds?: number;
          p_expires_at: string;
          p_institute_id: string;
          p_invitation_id: string;
          p_token_hash: string;
        };
        Returns: Json;
      };
      resolve_student_id_card: {
        Args: { p_card_token: string; p_institute_id: string };
        Returns: Json;
      };
      reverse_student_fee_allocation: {
        Args: {
          p_allocation_id: string;
          p_amount: number;
          p_institute_id: string;
          p_reason: string;
        };
        Returns: Json;
      };
      revoke_institute_member_invitation: {
        Args: { p_institute_id: string; p_invitation_id: string };
        Returns: Json;
      };
      revoke_institute_member_role: {
        Args: { p_institute_id: string; p_member_id: string; p_role_id: string };
        Returns: Json;
      };
      revoke_website_asset_safety: {
        Args: { p_actor_member_id: string; p_asset_id: string; p_website_id: string };
        Returns: Json;
      };
      revoke_website_content: {
        Args: {
          p_actor_member_id: string;
          p_reason: string;
          p_target_id: string;
          p_target_type: string;
          p_website_id: string;
        };
        Returns: Json;
      };
      rotate_institute_refresh_session: {
        Args: {
          p_institute_id?: string;
          p_ip_address?: unknown;
          p_new_hash: string;
          p_old_hash: string;
          p_user_agent?: string;
        };
        Returns: Json;
      };
      rotate_platform_refresh_session: {
        Args: {
          p_ip_address?: unknown;
          p_new_hash: string;
          p_old_hash: string;
          p_user_agent?: string;
        };
        Returns: Json;
      };
      save_student_competitive_attempt_answer: {
        Args: {
          p_attempt_id: string;
          p_expected_version: number;
          p_institute_id: string;
          p_marked_for_review: boolean;
          p_question_id: string;
          p_selected_option_ids: string[];
          p_student_id: string;
        };
        Returns: Json;
      };
      save_student_practice_attempt_answer: {
        Args: {
          p_attempt_id: string;
          p_expected_version: number;
          p_institute_id: string;
          p_marked_for_review: boolean;
          p_question_id: string;
          p_selected_option_ids: string[];
          p_student_id: string;
        };
        Returns: Json;
      };
      save_website_draft_configuration: {
        Args: { p_configuration: Json; p_expected_revision: number; p_website_id: string };
        Returns: Json;
      };
      select_website_primary_domain: {
        Args: { p_actor_member_id: string; p_domain_id: string; p_website_id: string };
        Returns: {
          created_at: string;
          error_code: string | null;
          hostname: string;
          id: string;
          is_primary: boolean;
          last_checked_at: string | null;
          ownership_verified_at: string | null;
          provider_cleanup_pending: boolean;
          provider_dns_instructions: NonNullable<Json>;
          provider_domain_id: string | null;
          provider_operation_id: string;
          provider_operation_pending: boolean;
          provider_verification: NonNullable<Json>;
          provider_verified_at: string | null;
          registrable_domain: string;
          routing_verified_at: string | null;
          ssl_ready_at: string | null;
          status: string;
          updated_at: string;
          verification_token: string | null;
          website_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "website_domains";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_activate_communication_price: {
        Args: { p_actor_platform_auth_id: string; p_price_id: string };
        Returns: {
          billable_unit: string;
          category: string;
          channel: string;
          created_at: string;
          created_by_platform_auth_id: string;
          currency: string;
          destination_scope: string;
          effective_from: string;
          effective_to: string | null;
          id: string;
          provider: string;
          provider_cost_currency: string | null;
          provider_cost_micro_units: number | null;
          provider_ownership_model: string;
          retired_at: string | null;
          retired_by_platform_auth_id: string | null;
          retirement_reason: string | null;
          selling_price_micro_paise: number | null;
          status: string;
          updated_at: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "communication_prices";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_activate_institute_owner: {
        Args: {
          p_auth_id: string;
          p_password_hash: string;
          p_token_hash: string;
          p_verified_at: string;
        };
        Returns: Json;
      };
      service_activate_owner_subscription: {
        Args: {
          p_agreed_price?: number;
          p_owner_auth_id: string;
          p_payment_confirmed: boolean;
          p_payment_reference: string;
          p_plan_version_id: string;
          p_starts_at?: string;
        };
        Returns: Json;
      };
      service_activate_student_profile: {
        Args: {
          p_activation_expires_at: string;
          p_activation_token_hash: string;
          p_actor_member_id: string;
          p_institute_id: string;
          p_login_code: string;
          p_student_id: string;
        };
        Returns: string;
      };
      service_activate_template_version: {
        Args: { p_expected_revision: number; p_template_id: string };
        Returns: boolean;
      };
      service_apply_communication_credit_adjustment: {
        Args: {
          p_actor_platform_auth_id: string;
          p_adjustment_type: string;
          p_amount_micro_paise: number;
          p_direction: string;
          p_evidence_reference: string;
          p_idempotency_key: string;
          p_institute_id: string;
          p_is_test?: boolean;
          p_reason: string;
          p_related_entry_id?: string;
        };
        Returns: Json;
      };
      service_apply_communication_provider_event: { Args: { p_event_id: string }; Returns: string };
      service_apply_sender_verification: {
        Args: {
          p_expected_version: number;
          p_failure_reason?: string;
          p_sender_id: string;
          p_verification_mode?: string;
          p_verification_status: string;
        };
        Returns: boolean;
      };
      service_apply_template_approval: {
        Args: {
          p_approval_id: string;
          p_approval_mode?: string;
          p_approval_status: string;
          p_expected_version: number;
          p_provider_template_ref?: string;
          p_rejection_reason?: string;
        };
        Returns: boolean;
      };
      service_attach_communication_credit_order: {
        Args: { p_order_id: string; p_purchase_id: string };
        Returns: {
          created_at: string;
          credit_funded_at: string | null;
          currency: string;
          fee_micro_paise: number;
          fee_paise: number;
          funding_status: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status: string;
          payment_verified_at: string | null;
          provider_order_created_at: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status: string;
          reconciliation_attempt_count: number;
          reconciliation_reason: string | null;
          refund_dispute_evidence: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise: number;
          tax_paise: number;
          updated_at: string;
          verification_metadata: NonNullable<Json>;
        };
        SetofOptions: {
          from: "*";
          to: "communication_credit_purchases";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_cancel_communication_request: {
        Args: {
          p_actor_member_id: string;
          p_institute_id: string;
          p_reason?: string;
          p_request_id: string;
        };
        Returns: Json;
      };
      service_cancel_delivery: {
        Args: {
          p_actor_member_id: string;
          p_delivery_id: string;
          p_institute_id: string;
          p_reason?: string | null;
        };
        Returns: Json;
      };
      service_change_student_password: {
        Args: { p_auth_id: string; p_keep_session_id: string; p_password_hash: string };
        Returns: boolean;
      };
      service_claim_communication_credit_order_creation: {
        Args: { p_purchase_id: string };
        Returns: boolean;
      };
      service_claim_communication_credit_purchase_reconciliation: {
        Args: { p_purchase_id: string };
        Returns: boolean;
      };
      service_claim_due_deliveries: {
        Args: {
          p_batch_size?: number;
          p_lease_seconds?: number;
          p_only_simulated?: boolean;
          p_worker_id: string;
        };
        Returns: {
          attempt_count: number;
          channel: string;
          destination_masked: string;
          destination_snapshot: string;
          enquiry_id: string;
          fencing_token: number;
          guardian_slot: number;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_simulated: boolean;
          max_attempts: number;
          member_id: string;
          provider: string;
          provider_config_id: string;
          provider_ownership_model: string;
          recipient_type: string;
          rendered_content: Json;
          rendered_subject: string;
          request_id: string;
          sender_identity_id: string;
          student_id: string;
          template_approval_id: string;
          template_id: string;
        }[];
      };
      service_claim_due_deliveries_scoped: {
        Args: {
          p_batch_size: number;
          p_claim_scope: string;
          p_institute_id?: string | null;
          p_lease_seconds: number;
          p_worker_id: string;
        };
        Returns: {
          attempt_count: number;
          billable_unit: string | null;
          channel: string;
          currency: string | null;
          destination_hash: string;
          destination_masked: string;
          destination_snapshot: string;
          enquiry_id: string | null;
          estimated_amount_micro_paise: number | null;
          estimated_units: number | null;
          fencing_token: number;
          guardian_slot: number | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_simulated: boolean;
          max_attempts: number;
          member_id: string | null;
          price_id: string | null;
          price_micro_paise: number | null;
          price_version: number | null;
          provider: string;
          provider_config_id: string | null;
          provider_ownership_model: string;
          recipient_type: string;
          rendered_content: Json;
          rendered_subject: string | null;
          request_category: string | null;
          request_id: string | null;
          request_recipient_id: string | null;
          request_status: string | null;
          request_type: string | null;
          reservation_status: string | null;
          reserved_allowance_units: number | null;
          reserved_credit_micro_paise: number | null;
          sender_identity_id: string | null;
          student_id: string | null;
          template_approval_id: string | null;
          template_id: string | null;
          usage_reservation_id: string | null;
        }[];
      };
      service_recover_stale_deliveries_scoped: { Args: { p_batch_size: number; p_institute_id: string }; Returns: Json };
      service_start_managed_resend_delivery_attempt: {
        Args: { p_correlation_id: string; p_delivery_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: Json;
      };
      service_claim_due_scheduled_announcements: {
        Args: { p_batch_size?: number; p_lease_seconds?: number; p_scheduler_id: string };
        Returns: {
          created_by: string;
          fencing_token: number;
          id: string;
          institute_id: string;
          revision: number;
          scheduled_at: string;
          updated_by: string;
        }[];
      };
      service_claim_due_scheduled_requests: {
        Args: { p_batch_size?: number; p_lease_seconds?: number; p_scheduler_id: string };
        Returns: {
          created_by_member_id: string;
          deferred_until: string;
          fencing_token: number;
          id: string;
          institute_id: string;
          schedule_revision: number;
          scheduled_at: string;
        }[];
      };
      service_claim_owner_trial: { Args: { p_owner_auth_id: string }; Returns: Json };
      service_claim_shared_outbox_events: {
        Args: {
          p_batch_size: number;
          p_lease_seconds: number;
          p_max_attempts: number;
          p_worker_id: string;
        };
        Returns: {
          aggregate_id: string;
          aggregate_type: string;
          attempt_count: number;
          available_at: string;
          created_at: string;
          event_type: string;
          event_version: number;
          fencing_token: number;
          id: string;
          idempotency_key: string;
          institute_id: string | null;
          last_error: string | null;
          locked_by: string | null;
          locked_until: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          status: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "shared_outbox_events";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      service_claim_shared_outbox_events_scoped: {
        Args: { p_batch_size: number; p_event_ids: string[]; p_lease_seconds: number; p_max_attempts: number; p_worker_id: string };
        Returns: {
          aggregate_id: string;
          aggregate_type: string;
          attempt_count: number;
          available_at: string;
          created_at: string;
          event_type: string;
          event_version: number;
          fencing_token: number;
          id: string;
          idempotency_key: string;
          institute_id: string | null;
          last_error: string | null;
          locked_by: string | null;
          locked_until: string | null;
          payload: NonNullable<Json>;
          processed_at: string | null;
          status: string;
        }[];
        SetofOptions: { from: '*'; to: 'shared_outbox_events'; isOneToOne: false; isSetofReturn: true };
      };
      service_communication_usage_period_bounds: {
        Args: { p_at: string; p_timezone: string };
        Returns: {
          period_end: string;
          period_start: string;
        }[];
      };
      service_complete_communication_credit_purchase: {
        Args: {
          p_is_test: boolean;
          p_payment_id: string;
          p_purchase_id: string;
          p_verified_metadata: Json;
        };
        Returns: {
          created_at: string;
          credit_funded_at: string | null;
          currency: string;
          fee_micro_paise: number;
          fee_paise: number;
          funding_status: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status: string;
          payment_verified_at: string | null;
          provider_order_created_at: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status: string;
          reconciliation_attempt_count: number;
          reconciliation_reason: string | null;
          refund_dispute_evidence: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise: number;
          tax_paise: number;
          updated_at: string;
          verification_metadata: NonNullable<Json>;
        };
        SetofOptions: {
          from: "*";
          to: "communication_credit_purchases";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_complete_shared_outbox_event: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_consume_student_password_reset: {
        Args: { p_password_hash: string; p_token_hash: string };
        Returns: string;
      };
      service_create_communication_credit_purchase: {
        Args: {
          p_account_scope: string;
          p_credit_micro_paise: number;
          p_credit_paise: number;
          p_environment: string;
          p_fee_micro_paise: number;
          p_fee_paise: number;
          p_fingerprint: string;
          p_idempotency_key: string;
          p_institute_id: string;
          p_member_id: string;
          p_receipt: string;
          p_tax_micro_paise: number;
          p_tax_paise: number;
        };
        Returns: {
          created_at: string;
          credit_funded_at: string | null;
          currency: string;
          fee_micro_paise: number;
          fee_paise: number;
          funding_status: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status: string;
          payment_verified_at: string | null;
          provider_order_created_at: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status: string;
          reconciliation_attempt_count: number;
          reconciliation_reason: string | null;
          refund_dispute_evidence: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise: number;
          tax_paise: number;
          updated_at: string;
          verification_metadata: NonNullable<Json>;
        };
        SetofOptions: {
          from: "*";
          to: "communication_credit_purchases";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_create_communication_price: {
        Args: {
          p_actor_platform_auth_id: string;
          p_billable_unit: string;
          p_category: string;
          p_channel: string;
          p_currency: string;
          p_destination_scope: string;
          p_effective_from: string;
          p_effective_to: string | null;
          p_provider: string;
          p_provider_cost_currency: string | null;
          p_provider_cost_micro_units: number | null;
          p_provider_ownership_model: string;
          p_selling_price_micro_paise: number | null;
        };
        Returns: {
          billable_unit: string;
          category: string;
          channel: string;
          created_at: string;
          created_by_platform_auth_id: string;
          currency: string;
          destination_scope: string;
          effective_from: string;
          effective_to: string | null;
          id: string;
          provider: string;
          provider_cost_currency: string | null;
          provider_cost_micro_units: number | null;
          provider_ownership_model: string;
          retired_at: string | null;
          retired_by_platform_auth_id: string | null;
          retirement_reason: string | null;
          selling_price_micro_paise: number | null;
          status: string;
          updated_at: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "communication_prices";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_create_member_notifications: {
        Args: {
          p_action_data?: Json;
          p_event_key: string;
          p_expires_at?: string | null;
          p_institute_id: string;
          p_member_ids: string[];
          p_message: string;
          p_notification_type: string;
          p_title: string;
        };
        Returns: Json;
      };
      service_defer_or_suppress_delivery: {
        Args: {
          p_delivery_id: string;
          p_fencing_token: number;
          p_next_attempt_at?: string | null;
          p_next_status: string;
          p_reason_code: string;
          p_worker_id: string;
        };
        Returns: boolean;
      };
      service_fail_shared_outbox_event: {
        Args: {
          p_error_code: string;
          p_event_id: string;
          p_fencing_token: number;
          p_max_attempts: number;
          p_retry_delay_ms: number;
          p_retryable: boolean;
          p_worker_id: string;
        };
        Returns: string;
      };
      service_finalize_scheduled_request: {
        Args: {
          p_counts: Json;
          p_deferred_until?: string;
          p_enqueue_outbox?: boolean;
          p_expected_schedule_revision: number;
          p_fencing_token: number;
          p_institute_id: string;
          p_next_status: string;
          p_recipients: Json;
          p_request_id: string;
          p_scheduler_id: string;
        };
        Returns: Json;
      };
      service_finish_delivery_attempt: {
        Args: {
          p_attempt_id: string;
          p_attempt_status: string;
          p_delivery_id: string;
          p_delivery_status: string;
          p_error_code?: string | null;
          p_error_message?: string | null;
          p_fencing_token: number;
          p_next_retry_at?: string | null;
          p_provider_message_id?: string | null;
          p_retryable?: boolean;
          p_safe_meta?: Json;
          p_uncertain?: boolean;
          p_worker_id: string;
        };
        Returns: boolean;
      };
      service_get_communication_accounting_reconciliation: {
        Args: { p_institute_id: string; p_is_test: boolean };
        Returns: Json;
      };
      service_handle_academic_communication_event: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_announcement_published_notification: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_com_be22_owner_notification: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_communication_request_submitted: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_fee_communication_event: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_member_invitation_notification: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_handle_student_lifecycle_notification: {
        Args: { p_event_id: string; p_fencing_token: number; p_worker_id: string };
        Returns: boolean;
      };
      service_ingest_communication_credit_payment_event: {
        Args: {
          p_account_scope: string;
          p_environment: string;
          p_event_id: string;
          p_event_type: string;
          p_order_id: string;
          p_payment_id: string;
          p_safe_evidence: Json;
        };
        Returns: string;
      };
      service_ingest_communication_provider_event: {
        Args: {
          p_billing_evidence: Json;
          p_channel: string;
          p_event_key: string;
          p_event_type: string;
          p_normalized_status: string;
          p_occurred_at: string | null;
          p_payload_hash: string;
          p_provider: string;
          p_provider_account_ref: string | null;
          p_provider_config_id: string;
          p_provider_event_id: string | null;
          p_provider_message_id: string | null;
          p_provider_request_id: string | null;
          p_provider_sender_ref: string | null;
          p_recipient: string | null;
          p_safe_payload: Json;
          p_verification_method: string;
        };
        Returns: Json;
      };
      service_list_exam_reminder_candidates: {
        Args: { p_batch_size?: number };
        Returns: {
          deadline_revision: string;
          exam_id: string;
          institute_id: string;
          starts_at: string;
        }[];
      };
      service_list_fee_installment_reminder_candidates: {
        Args: { p_batch_size?: number; p_category: string };
        Returns: {
          deadline_revision: string;
          due_date: string;
          installment_id: string;
          institute_id: string;
          timezone: string;
        }[];
      };
      service_list_student_visible_announcements: {
        Args: {
          p_institute_id: string;
          p_limit: number;
          p_now: string;
          p_offset: number;
          p_student_id: string;
        };
        Returns: Json;
      };
      service_manual_retry_delivery: {
        Args: { p_actor_member_id: string; p_delivery_id: string; p_institute_id: string };
        Returns: Json;
      };
      service_mark_communication_credit_payment_event_processed: {
        Args: { p_event_id: string };
        Returns: boolean;
      };
      service_mark_communication_credit_purchase: {
        Args: {
          p_payment_status: string;
          p_purchase_id: string;
          p_purchase_status: string;
          p_reason: string;
        };
        Returns: {
          created_at: string;
          credit_funded_at: string | null;
          currency: string;
          fee_micro_paise: number;
          fee_paise: number;
          funding_status: string;
          gateway: string;
          gateway_account_scope: string;
          gateway_environment: string;
          gateway_order_id: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string;
          initiated_by_member_id: string;
          institute_id: string;
          ledger_entry_id: string | null;
          payable_micro_paise: number;
          payable_paise: number;
          payment_status: string;
          payment_verified_at: string | null;
          provider_order_created_at: string | null;
          provider_receipt: string;
          purchase_reference: string;
          purchase_status: string;
          reconciliation_attempt_count: number;
          reconciliation_reason: string | null;
          refund_dispute_evidence: NonNullable<Json>;
          request_fingerprint: string;
          requested_credit_micro_paise: number;
          requested_credit_paise: number;
          tax_micro_paise: number;
          tax_paise: number;
          updated_at: string;
          verification_metadata: NonNullable<Json>;
        };
        SetofOptions: {
          from: "*";
          to: "communication_credit_purchases";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_platform_communication_overview: {
        Args: { p_from: string; p_to: string };
        Returns: Json;
      };
      service_publish_announcement: {
        Args: {
          p_actor_member_id: string;
          p_announcement_id: string;
          p_counts: Json;
          p_idempotency_key?: string;
          p_institute_id: string;
          p_recipients: Json;
          p_source?: string;
        };
        Returns: Json;
      };
      service_publish_outbox_event: {
        Args: {
          p_aggregate_id: string;
          p_aggregate_type: string;
          p_available_at?: string | null;
          p_event_type: string;
          p_event_version: number;
          p_idempotency_key: string;
          p_institute_id: string | null;
          p_payload: Json;
        };
        Returns: {
          event_id: string;
          event_status: string;
          inserted: boolean;
        }[];
      };
      service_record_communication_consent: {
        Args: {
          p_action: string;
          p_actor_member_id: string;
          p_category: string;
          p_channel: string;
          p_destination_hash: string;
          p_evidence_document_id?: string;
          p_expected_updated_at: string;
          p_guardian_key?: string;
          p_guardian_slot?: number;
          p_institute_id: string;
          p_subject_id: string;
          p_subject_type: string;
        };
        Returns: string;
      };
      service_record_communication_credit_funding: {
        Args: {
          p_actor_platform_auth_id: string;
          p_amount_micro_paise: number;
          p_evidence_reference: string;
          p_funding_type: string;
          p_idempotency_key: string;
          p_institute_id: string;
          p_reason: string;
        };
        Returns: {
          actor_member_id: string | null;
          actor_platform_auth_id: string | null;
          amount_micro_paise: number;
          available_balance_delta_micro_paise: number;
          created_at: string;
          credit_purchase_id: string | null;
          currency: string;
          delivery_id: string | null;
          evidence_reference: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          is_test: boolean;
          reason: string;
          related_entry_id: string | null;
          request_id: string | null;
          reservation_id: string | null;
          reserved_balance_delta_micro_paise: number;
          transaction_type: string;
        };
        SetofOptions: {
          from: "*";
          to: "communication_credit_ledger";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_record_communication_credit_purchase_exception: {
        Args: { p_payment_event_id: string; p_purchase_id: string };
        Returns: boolean;
      };
      service_record_exam_reminder_occurrence: {
        Args: {
          p_deadline_revision: string;
          p_exam_id: string;
          p_institute_id: string;
          p_interval_key: string;
          p_occurrence_key: string;
          p_scheduled_for: string;
        };
        Returns: boolean;
      };
      service_record_fee_installment_reminder_occurrence: {
        Args: {
          p_category: string;
          p_deadline_revision: string;
          p_installment_id: string;
          p_institute_id: string;
          p_interval_key: string;
          p_occurrence_key: string;
          p_scheduled_for: string;
        };
        Returns: boolean;
      };
      service_recover_expired_shared_outbox_events: {
        Args: { p_batch_size: number; p_max_attempts: number };
        Returns: Json;
      };
      service_recover_expired_shared_outbox_events_scoped: {
        Args: { p_batch_size: number; p_event_ids: string[]; p_max_attempts: number };
        Returns: Json;
      };
      service_recover_stale_deliveries: { Args: { p_batch_size?: number }; Returns: Json };
      service_release_scheduled_announcement: {
        Args: {
          p_announcement_id: string;
          p_fencing_token: number;
          p_institute_id: string;
          p_scheduler_id: string;
        };
        Returns: boolean;
      };
      service_renew_owner_subscription: {
        Args: {
          p_agreed_price?: number;
          p_payment_confirmed?: boolean;
          p_payment_reference?: string;
          p_plan_version_id?: string;
          p_subscription_id: string;
        };
        Returns: Json;
      };
      service_renew_shared_outbox_lease: {
        Args: {
          p_event_id: string;
          p_fencing_token: number;
          p_lease_seconds: number;
          p_worker_id: string;
        };
        Returns: boolean;
      };
      service_requeue_provider_events_for_delivery: {
        Args: {
          p_actor_member_id: string;
          p_delivery_id: string;
          p_institute_id: string;
          p_reason: string;
        };
        Returns: number;
      };
      service_reschedule_communication_request: {
        Args: {
          p_actor_member_id: string;
          p_expected_schedule_revision: number | null;
          p_institute_id: string;
          p_request_id: string;
          p_scheduled_at: string;
        };
        Returns: Json;
      };
      service_reserve_communication_usage_batch: {
        Args: {
          p_institute_id: string;
          p_is_test: boolean;
          p_items: Json;
          p_prepaid_credits_eligible: boolean;
        };
        Returns: Json;
      };
      service_resolve_communication_usage_period: {
        Args: {
          p_at: string;
          p_channel: string;
          p_included_allowance_limit: number;
          p_institute_id: string;
          p_is_test: boolean;
          p_plan_version_id: string;
          p_subscription_id: string;
        };
        Returns: {
          adjustment_metadata: NonNullable<Json>;
          channel: string;
          consumed_units: number;
          created_at: string;
          id: string;
          included_allowance_limit: number | null;
          institute_id: string;
          is_test: boolean;
          period_end: string;
          period_start: string;
          plan_version_id: string | null;
          reserved_units: number;
          subscription_id: string | null;
          timezone_snapshot: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "communication_usage_periods";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_resolve_communication_usage_reservation: {
        Args: {
          p_actual_units: number;
          p_evidence_reference: string;
          p_institute_id: string;
          p_is_test: boolean;
          p_outcome: string;
          p_reservation_id: string;
        };
        Returns: Json;
      };
      service_retire_communication_price: {
        Args: { p_actor_platform_auth_id: string; p_price_id: string; p_reason: string };
        Returns: {
          billable_unit: string;
          category: string;
          channel: string;
          created_at: string;
          created_by_platform_auth_id: string;
          currency: string;
          destination_scope: string;
          effective_from: string;
          effective_to: string | null;
          id: string;
          provider: string;
          provider_cost_currency: string | null;
          provider_cost_micro_units: number | null;
          provider_ownership_model: string;
          retired_at: string | null;
          retired_by_platform_auth_id: string | null;
          retirement_reason: string | null;
          selling_price_micro_paise: number | null;
          status: string;
          updated_at: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "communication_prices";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      service_revalidate_exam_reminder: {
        Args: {
          p_deadline_revision: string;
          p_exam_id: string;
          p_institute_id: string;
          p_interval_key: string;
          p_scheduled_for: string;
        };
        Returns: Json;
      };
      service_revalidate_fee_installment_reminder: {
        Args: {
          p_category: string;
          p_deadline_revision: string;
          p_installment_id: string;
          p_institute_id: string;
          p_interval_key: string;
        };
        Returns: Json;
      };
      service_rotate_provider_credential: {
        Args: {
          p_config_id: string;
          p_expected_key_version: string;
          p_expected_version: number;
          p_new_envelope: Json;
          p_new_key_version: string;
        };
        Returns: boolean;
      };
      service_start_delivery_attempt: {
        Args: {
          p_correlation_id: string;
          p_delivery_id: string;
          p_fencing_token: number;
          p_is_simulated?: boolean;
          p_worker_id: string;
        };
        Returns: Json;
      };
      service_submit_communication_request: {
        Args: {
          p_actor_member_id: string;
          p_enqueue_outbox?: boolean;
          p_institute_id: string;
          p_recipients: Json;
          p_request: Json;
        };
        Returns: Json;
      };
      service_submit_public_student_enquiry: {
        Args: {
          p_branch_id?: string;
          p_course_ids?: string[];
          p_email?: string;
          p_guardian_name?: string;
          p_guardian_phone?: string;
          p_idempotency_key?: string;
          p_institute_identifier: string;
          p_message?: string;
          p_phone?: string;
          p_student_name: string;
        };
        Returns: Json;
      };
      service_submit_public_website_enquiry: {
        Args: {
          p_attribution?: Json;
          p_branch_ref?: string;
          p_contact_consent: boolean;
          p_course_slug?: string;
          p_email?: string;
          p_idempotency_key?: string;
          p_message?: string;
          p_phone: string;
          p_privacy_acknowledged: boolean;
          p_privacy_policy_reference: string;
          p_student_name: string;
          p_website_slug: string;
        };
        Returns: Json;
      };
      service_submit_public_website_enquiry_at_revision: {
        Args: {
          p_attribution?: Json;
          p_branch_ref?: string;
          p_contact_consent: boolean;
          p_course_slug?: string;
          p_email?: string;
          p_idempotency_key?: string;
          p_message?: string;
          p_phone: string;
          p_privacy_acknowledged: boolean;
          p_privacy_policy_reference: string;
          p_published_revision: number;
          p_student_name: string;
          p_website_slug: string;
        };
        Returns: Json;
      };
      set_academic_course_branch_pricing: {
        Args: {
          p_branch_id: string;
          p_course_id: string;
          p_fee_override?: number;
          p_institute_id: string;
        };
        Returns: Json;
      };
      set_academic_course_branches: {
        Args: {
          p_branch_availability_type: string;
          p_branches?: Json;
          p_course_id: string;
          p_institute_id: string;
        };
        Returns: Json;
      };
      set_academic_exam_questions: {
        Args: { p_exam_id: string; p_institute_id: string; p_paper_id: string; p_questions: Json };
        Returns: Json;
      };
      set_default_institute_branch: {
        Args: { p_branch_id: string; p_institute_id: string };
        Returns: Json;
      };
      set_institute_member_branch_access: {
        Args: {
          p_branch_access_type: string;
          p_branch_ids?: string[];
          p_institute_id: string;
          p_member_id: string;
        };
        Returns: Json;
      };
      set_institute_member_roles: {
        Args: { p_institute_id: string; p_member_id: string; p_role_ids: string[] };
        Returns: Json;
      };
      set_platform_auth_roles: {
        Args: { p_auth_id: string; p_role_ids: string[] };
        Returns: undefined;
      };
      set_platform_plan_version_entitlements: {
        Args: { p_entitlements: Json; p_plan_id: string; p_version_id: string };
        Returns: undefined;
      };
      set_platform_role_permissions: {
        Args: { p_permission_ids: string[]; p_role_id: string };
        Returns: undefined;
      };
      start_student_competitive_exam_attempt: {
        Args: {
          p_enrollment_id: string;
          p_exam_id: string;
          p_institute_id: string;
          p_student_id: string;
        };
        Returns: Json;
      };
      start_student_practice_attempt: {
        Args: {
          p_enrollment_id: string;
          p_exam_id: string;
          p_institute_id: string;
          p_student_id: string;
        };
        Returns: Json;
      };
      submit_student_competitive_attempt: {
        Args: { p_attempt_id: string; p_institute_id: string; p_student_id: string };
        Returns: Json;
      };
      submit_student_practice_attempt: {
        Args: { p_attempt_id: string; p_institute_id: string; p_student_id: string };
        Returns: Json;
      };
      sync_platform_subscription_lifecycles: { Args: { p_owner_auth_id?: string }; Returns: Json };
      terminate_institute_employee: {
        Args: { p_employee_id: string; p_institute_id: string; p_leaving_date?: string };
        Returns: Json;
      };
      unpublish_website: {
        Args: {
          p_actor_member_id: string;
          p_expected_draft_revision: number;
          p_website_id: string;
        };
        Returns: Json;
      };
      update_academic_batch: {
        Args: {
          p_batch_id: string;
          p_capacity?: number;
          p_description?: string;
          p_end_date?: string;
          p_institute_id: string;
          p_name?: string;
          p_session_id?: string;
          p_set_capacity?: boolean;
          p_set_description?: boolean;
          p_set_end_date?: boolean;
          p_set_session?: boolean;
          p_set_start_date?: boolean;
          p_start_date?: string;
        };
        Returns: Json;
      };
      update_academic_course: {
        Args: {
          p_base_fee?: number;
          p_branch_availability_type?: string;
          p_branches?: Json;
          p_course_id: string;
          p_description?: string;
          p_duration_unit?: string;
          p_duration_value?: number;
          p_institute_id: string;
          p_name?: string;
          p_set_branches?: boolean;
          p_set_description?: boolean;
          p_set_duration?: boolean;
        };
        Returns: Json;
      };
      update_academic_session: {
        Args: {
          p_end_date?: string;
          p_institute_id: string;
          p_name?: string;
          p_session_id: string;
          p_start_date?: string;
        };
        Returns: Json;
      };
      update_academic_subject: {
        Args: {
          p_description?: string;
          p_institute_id: string;
          p_name?: string;
          p_set_description?: boolean;
          p_subject_id: string;
        };
        Returns: Json;
      };
      update_admission_draft: {
        Args: {
          p_draft_id: string;
          p_expected_revision?: number;
          p_institute_id: string;
          p_patch: Json;
        };
        Returns: {
          admission_date: string | null;
          batch_id: string | null;
          branch_id: string | null;
          completed_at: string | null;
          completed_by: string | null;
          completed_enrollment_id: string | null;
          completed_fee_agreement_id: string | null;
          completed_student_id: string | null;
          completion_idempotency_key: string | null;
          course_id: string | null;
          created_at: string;
          created_by: string;
          current_step: number;
          discard_reason: string | null;
          discarded_at: string | null;
          discarded_by: string | null;
          enquiry_id: string | null;
          entry_type: string;
          expected_end_date: string | null;
          fee_payload: NonNullable<Json>;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          intended_payment_payload: NonNullable<Json>;
          notes: string | null;
          observed_base_amount: number | null;
          revision: number;
          roll_number: string | null;
          session_id: string | null;
          start_date: string | null;
          status: string;
          student_id: string | null;
          student_payload: NonNullable<Json>;
          updated_at: string;
          updated_by: string;
        };
        SetofOptions: {
          from: "*";
          to: "admission_drafts";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_institute_branch: {
        Args: {
          p_address?: string;
          p_branch_id: string;
          p_city?: string;
          p_email?: string;
          p_institute_id: string;
          p_name?: string;
          p_phone?: string;
          p_postal_code?: string;
          p_set_address?: boolean;
          p_set_city?: boolean;
          p_set_email?: boolean;
          p_set_phone?: boolean;
          p_set_postal_code?: boolean;
          p_set_state?: boolean;
          p_state?: string;
        };
        Returns: Json;
      };
      update_institute_classroom: {
        Args: {
          p_amenities?: Json;
          p_capacity?: number;
          p_classroom_id: string;
          p_description?: string;
          p_institute_id: string;
          p_name?: string;
          p_set_amenities?: boolean;
          p_set_capacity?: boolean;
          p_set_description?: boolean;
        };
        Returns: Json;
      };
      update_institute_employee: {
        Args: {
          p_designation?: string;
          p_employee_id: string;
          p_employment_type?: string;
          p_institute_id: string;
          p_joining_date?: string;
          p_leaving_date?: string;
          p_set_joining_date?: boolean;
          p_set_leaving_date?: boolean;
        };
        Returns: Json;
      };
      update_institute_member: {
        Args: {
          p_address?: string;
          p_avatar_url?: string;
          p_branch_access_type?: string;
          p_branch_ids?: string[];
          p_date_of_birth?: string;
          p_email?: string;
          p_first_name?: string;
          p_gender?: string;
          p_institute_id: string;
          p_last_name?: string;
          p_member_id: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_role_ids?: string[];
          p_set_address?: boolean;
          p_set_avatar_url?: boolean;
          p_set_branches?: boolean;
          p_set_date_of_birth?: boolean;
          p_set_email?: boolean;
          p_set_gender?: boolean;
          p_set_last_name?: boolean;
          p_set_notification_preferences?: boolean;
          p_set_phone?: boolean;
          p_set_roles?: boolean;
        };
        Returns: Json;
      };
      update_institute_professor: {
        Args: {
          p_bio?: string;
          p_institute_id: string;
          p_professor_id: string;
          p_qualifications?: string;
          p_set_bio?: boolean;
          p_set_qualifications?: boolean;
          p_set_teaching_experience_months?: boolean;
          p_teaching_experience_months?: number;
        };
        Returns: Json;
      };
      update_institute_role: {
        Args: {
          p_description?: string;
          p_institute_id: string;
          p_name?: string;
          p_permission_ids?: string[];
          p_role_id: string;
          p_set_description?: boolean;
          p_status?: string;
        };
        Returns: Json;
      };
      update_professor_batch_assignment: {
        Args: {
          p_assignment_id: string;
          p_end_date?: string;
          p_institute_id: string;
          p_set_end_date?: boolean;
          p_set_subject?: boolean;
          p_start_date?: string;
          p_subject_id?: string;
        };
        Returns: Json;
      };
      update_student_enquiry: {
        Args: {
          p_assigned_member_id?: string;
          p_branch_id?: string;
          p_course_ids?: string[];
          p_email?: string;
          p_enquiry_id: string;
          p_guardian_name?: string;
          p_guardian_phone?: string;
          p_institute_id: string;
          p_lost_reason?: string;
          p_message?: string;
          p_phone?: string;
          p_source?: string;
          p_source_details?: Json;
          p_status?: string;
          p_student_name?: string;
        };
        Returns: {
          assigned_member_id: string | null;
          branch_id: string | null;
          contact_consent_at: string | null;
          converted_at: string | null;
          created_at: string;
          created_by: string | null;
          email: string | null;
          enquiry_code: string;
          guardian_name: string | null;
          guardian_phone: string | null;
          id: string;
          idempotency_key: string | null;
          institute_id: string;
          lost_reason: string | null;
          message: string | null;
          phone: string | null;
          privacy_acknowledged_at: string | null;
          privacy_policy_reference: string | null;
          source: string;
          source_details: NonNullable<Json>;
          status: string;
          student_id: string | null;
          student_name: string;
          updated_at: string;
          website_attribution: Json | null;
          website_id: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "student_enquiries";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_student_enquiry_followup: {
        Args: {
          p_completed_at?: string;
          p_enquiry_id: string;
          p_followup_at?: string;
          p_followup_id: string;
          p_institute_id: string;
          p_interaction_type?: string;
          p_notes?: string;
          p_outcome?: string;
          p_status?: string;
        };
        Returns: {
          completed_at: string | null;
          created_at: string;
          enquiry_id: string;
          followup_at: string | null;
          id: string;
          institute_id: string;
          interaction_type: string;
          member_id: string;
          notes: string | null;
          outcome: string | null;
          status: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "student_enquiry_followups";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_student_enrollment_status: {
        Args: {
          p_cancellation_reason?: string;
          p_effective_date?: string;
          p_enrollment_id: string;
          p_institute_id: string;
          p_status: string;
        };
        Returns: {
          admission_date: string;
          admitted_by: string;
          branch_id: string;
          cancellation_reason: string | null;
          cancelled_at: string | null;
          completed_at: string | null;
          course_id: string;
          created_at: string;
          enquiry_id: string | null;
          enrollment_code: string;
          expected_end_date: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          notes: string | null;
          session_id: string | null;
          start_date: string | null;
          status: string;
          student_id: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "student_enrollments";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_student_profile: {
        Args: {
          p_address?: string;
          p_blood_group?: string;
          p_city?: string;
          p_date_of_birth?: string;
          p_education_details?: Json;
          p_email?: string;
          p_first_name?: string;
          p_gender?: string;
          p_guardian_details?: Json;
          p_institute_id: string;
          p_last_name?: string;
          p_notes?: string;
          p_notification_preferences?: Json;
          p_phone?: string;
          p_photo_url?: string;
          p_postal_code?: string;
          p_state?: string;
          p_status?: string;
          p_student_id: string;
        };
        Returns: {
          address: string | null;
          auth_id: string | null;
          blood_group: string | null;
          city: string | null;
          created_at: string;
          created_by: string | null;
          date_of_birth: string | null;
          education_details: NonNullable<Json>;
          email: string | null;
          first_name: string;
          gender: string | null;
          guardian_details: NonNullable<Json>;
          id: string;
          institute_id: string;
          last_name: string | null;
          notes: string | null;
          notification_preferences: NonNullable<Json>;
          phone: string | null;
          photo_url: string | null;
          postal_code: string | null;
          state: string | null;
          status: string;
          student_code: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "students";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      update_website_asset_metadata: {
        Args: {
          p_alt_text?: string;
          p_asset_id: string;
          p_asset_type?: string;
          p_website_id: string;
        };
        Returns: Json;
      };
      upsert_subscription_override: {
        Args: {
          p_feature_id: string;
          p_is_enabled: boolean;
          p_limit_value: number;
          p_reason: string;
          p_subscription_id: string;
        };
        Returns: Json;
      };
      verify_external_student_achievement: {
        Args: { p_achievement_id: string; p_institute_id: string };
        Returns: Json;
      };
      verify_student_document: {
        Args: {
          p_document_id: string;
          p_institute_id: string;
          p_student_id: string;
          p_verification_status: string;
        };
        Returns: {
          created_at: string;
          description: string | null;
          document_type: string;
          file_id: string;
          id: string;
          institute_id: string;
          name: string;
          student_id: string;
          updated_at: string;
          uploaded_by: string;
          verification_status: string;
          verified_at: string | null;
          verified_by: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "student_documents";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      void_institute_expense: {
        Args: { p_expense_id: string; p_institute_id: string; p_reason: string };
        Returns: {
          amount: number;
          branch_id: string | null;
          category: string;
          created_at: string;
          description: string | null;
          expense_code: string;
          expense_date: string;
          file_id: string | null;
          id: string;
          idempotency_key: string;
          institute_id: string;
          paid_to: string | null;
          payment_method: string;
          recorded_by: string;
          title: string;
          transaction_reference: string | null;
          updated_at: string;
          void_reason: string | null;
          voided_at: string | null;
          voided_by: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "institute_expenses";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      void_student_fee_payment: {
        Args: { p_institute_id: string; p_payment_id: string; p_reason: string };
        Returns: Json;
      };
      website_achievement_snapshot: {
        Args: { p_achievement_ids: string[]; p_website_id: string };
        Returns: Json;
      };
      website_public_availability: { Args: { p_website_id: string }; Returns: Json };
      website_public_content_safety: { Args: { p_website_id: string }; Returns: Json };
      website_published_content_eligible: {
        Args: { p_target_id: string; p_target_type: string; p_website_id: string };
        Returns: boolean;
      };
      website_testimonial_draft_eligible: {
        Args: { p_testimonial_id: string; p_website_id: string };
        Returns: boolean;
      };
      website_testimonial_publicly_eligible: {
        Args: { p_testimonial_id: string; p_website_id: string };
        Returns: boolean;
      };
      withdraw_student_achievement_consent: {
        Args: { p_achievement_id: string; p_reason?: string };
        Returns: Json;
      };
      withdraw_website_faculty_consent: {
        Args: { p_professor_id: string; p_website_id: string };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;

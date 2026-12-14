-- =============================================================================
-- MİRA v2.11 — Supabase Tam Şeması (Tam RLS Sıkılaştırması, Sütun Koruma Trigger'ları & Güvenli Senkron)
-- (Bulut Eşitleme + Topluluk + Forumlar + DM + Engelleme + Profil Fotoğrafı/Biyografi + Makaleler)
-- Kurulum: Supabase Dashboard -> SQL Editor -> New Query -> Yapıştır -> Run
-- =============================================================================

-- 1) KİŞİSEL VERİ BULUT EŞİTLEME TABLOSU (PC · Web · Android · iPhone)
CREATE TABLE IF NOT EXISTS public.mira_sync_items (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    collection text NOT NULL,
    item_id text NOT NULL,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz NULL,
    server_updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, collection, item_id),
    CONSTRAINT mira_sync_valid_collection CHECK (
        collection IN (
            'profile', 'rules', 'tasks', 'task_events', 'focus_sessions',
            'checkins', 'care_checkins', 'routines', 'medications',
            'medication_logs', 'support_logs', 'app_usage_logs',
            'app_limits', 'health_metrics', 'adhd_assessments', 'pet_companion'
        )
    )
);

ALTER TABLE public.mira_sync_items DROP CONSTRAINT IF EXISTS mira_sync_valid_collection;
ALTER TABLE public.mira_sync_items ADD CONSTRAINT mira_sync_valid_collection CHECK (
    collection IN (
        'profile', 'rules', 'tasks', 'task_events', 'focus_sessions',
        'checkins', 'care_checkins', 'routines', 'medications',
        'medication_logs', 'support_logs', 'app_usage_logs',
        'app_limits', 'health_metrics', 'adhd_assessments', 'pet_companion'
    )
);

CREATE INDEX IF NOT EXISTS idx_mira_sync_user_server_ts
    ON public.mira_sync_items (user_id, server_updated_at DESC);

ALTER TABLE public.mira_sync_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_select_own" ON public.mira_sync_items;
CREATE POLICY "mira_select_own" ON public.mira_sync_items
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_insert_own" ON public.mira_sync_items;
CREATE POLICY "mira_insert_own" ON public.mira_sync_items
    FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_update_own" ON public.mira_sync_items;
CREATE POLICY "mira_update_own" ON public.mira_sync_items
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_delete_own" ON public.mira_sync_items;
CREATE POLICY "mira_delete_own" ON public.mira_sync_items
    FOR DELETE USING (auth.uid() = user_id);

-- Akıllı görev birleştirici: iki cihaz çevrimdışıyken aynı görevde farklı alt adımları
-- işaretlediyse (veya sayaç artırdıysa) LWW sırasında diğer cihazın tikini sessizce ezmez.
CREATE OR REPLACE FUNCTION public.mira_merge_task_payload(
    p_existing jsonb,
    p_incoming jsonb,
    p_incoming_wins boolean
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
    v_base jsonb;
    v_other jsonb;
    v_merged_subs jsonb := '[]'::jsonb;
    v_sub jsonb;
    v_txt text;
    v_done boolean;
    v_other_done boolean;
    v_seen text[] := ARRAY[]::text[];
    v_start int;
    v_postpone int;
BEGIN
    IF p_existing IS NULL OR jsonb_typeof(p_existing) <> 'object' THEN
        RETURN coalesce(p_incoming, '{}'::jsonb);
    END IF;
    IF p_incoming IS NULL OR jsonb_typeof(p_incoming) <> 'object' THEN
        RETURN p_existing;
    END IF;

    IF p_incoming_wins THEN
        v_base := p_incoming;
        v_other := p_existing;
    ELSE
        v_base := p_existing;
        v_other := p_incoming;
    END IF;

    -- Alt adımları metne göre birleştir; herhangi bir cihazda tamamlanan (done=true) alt adım korunur
    IF jsonb_typeof(v_base->'substeps') = 'array' OR jsonb_typeof(v_other->'substeps') = 'array' THEN
        IF jsonb_typeof(v_base->'substeps') = 'array' THEN
            FOR v_sub IN SELECT * FROM jsonb_array_elements(v_base->'substeps')
            LOOP
                v_txt := trim(coalesce(v_sub->>'text', ''));
                IF v_txt = '' THEN CONTINUE; END IF;
                v_done := coalesce((v_sub->>'done')::boolean, false);
                IF NOT v_done AND jsonb_typeof(v_other->'substeps') = 'array' THEN
                    SELECT EXISTS (
                        SELECT 1 FROM jsonb_array_elements(v_other->'substeps') os
                        WHERE lower(trim(coalesce(os->>'text', ''))) = lower(v_txt)
                          AND coalesce((os->>'done')::boolean, false) = true
                    ) INTO v_other_done;
                    v_done := v_done OR coalesce(v_other_done, false);
                END IF;
                v_merged_subs := v_merged_subs || jsonb_build_array(jsonb_build_object('text', v_txt, 'done', v_done));
                v_seen := array_append(v_seen, lower(v_txt));
            END LOOP;
        END IF;

        IF jsonb_typeof(v_other->'substeps') = 'array' THEN
            FOR v_sub IN SELECT * FROM jsonb_array_elements(v_other->'substeps')
            LOOP
                v_txt := trim(coalesce(v_sub->>'text', ''));
                IF v_txt = '' OR lower(v_txt) = ANY(v_seen) THEN CONTINUE; END IF;
                v_done := coalesce((v_sub->>'done')::boolean, false);
                v_merged_subs := v_merged_subs || jsonb_build_array(jsonb_build_object('text', v_txt, 'done', v_done));
                v_seen := array_append(v_seen, lower(v_txt));
            END LOOP;
        END IF;
        v_base := jsonb_set(v_base, '{substeps}', v_merged_subs, true);
    END IF;

    -- Sayaçlarda büyük değeri koru (veri kaybını önle)
    v_start := GREATEST(coalesce((v_base->>'start_count')::int, 0), coalesce((v_other->>'start_count')::int, 0));
    v_postpone := GREATEST(coalesce((v_base->>'postpone_count')::int, 0), coalesce((v_other->>'postpone_count')::int, 0));
    v_base := jsonb_set(v_base, '{start_count}', to_jsonb(v_start), true);
    v_base := jsonb_set(v_base, '{postpone_count}', to_jsonb(v_postpone), true);

    -- Kazanan tarafta not boş ama diğer tarafta doluysa notu koru
    IF trim(coalesce(v_base->>'notes', '')) = '' AND trim(coalesce(v_other->>'notes', '')) <> '' THEN
        v_base := jsonb_set(v_base, '{notes}', v_other->'notes', true);
    END IF;

    RETURN v_base;
END;
$$;

CREATE OR REPLACE FUNCTION public.mira_sync_merge(
    p_changes jsonb DEFAULT '[]'::jsonb,
    p_tombstones jsonb DEFAULT '[]'::jsonb,
    p_since timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_now timestamptz := now();
    v_item jsonb;
    v_tomb jsonb;
    v_col text;
    v_id text;
    v_ts timestamptz;
    v_items jsonb;
    v_tombs jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Kimlik dogrulama gerekli (oturum acin).';
    END IF;

    IF jsonb_typeof(p_changes) = 'array' THEN
        FOR v_item IN SELECT * FROM jsonb_array_elements(p_changes)
        LOOP
            v_col := coalesce(v_item->>'collection', '');
            v_id := coalesce(v_item->>'item_id', '');
            IF v_col = '' OR v_id = '' THEN CONTINUE; END IF;
            BEGIN
                v_ts := LEAST(coalesce((v_item->>'updated_at')::timestamptz, v_now), v_now + interval '2 minutes');
            EXCEPTION WHEN OTHERS THEN
                v_ts := v_now;
            END;

            INSERT INTO public.mira_sync_items (
                user_id, collection, item_id, payload, updated_at, deleted_at, server_updated_at
            )
            VALUES (
                v_uid, v_col, v_id, coalesce(v_item->'payload', '{}'::jsonb), v_ts, NULL, v_now
            )
            ON CONFLICT (user_id, collection, item_id) DO UPDATE SET
                payload = CASE
                    WHEN public.mira_sync_items.deleted_at IS NOT NULL AND excluded.updated_at <= public.mira_sync_items.deleted_at
                    THEN public.mira_sync_items.payload
                    WHEN public.mira_sync_items.collection = 'tasks'
                    THEN public.mira_merge_task_payload(
                        public.mira_sync_items.payload,
                        excluded.payload,
                        excluded.updated_at >= public.mira_sync_items.updated_at
                    )
                    WHEN excluded.updated_at >= public.mira_sync_items.updated_at
                    THEN excluded.payload
                    ELSE public.mira_sync_items.payload
                END,
                updated_at = CASE
                    WHEN excluded.updated_at >= public.mira_sync_items.updated_at
                         AND (public.mira_sync_items.deleted_at IS NULL OR excluded.updated_at > public.mira_sync_items.deleted_at)
                    THEN excluded.updated_at
                    ELSE public.mira_sync_items.updated_at
                END,
                deleted_at = CASE
                    WHEN excluded.updated_at > coalesce(public.mira_sync_items.deleted_at, '-infinity'::timestamptz)
                         AND excluded.updated_at >= public.mira_sync_items.updated_at
                    THEN NULL
                    ELSE public.mira_sync_items.deleted_at
                END,
                server_updated_at = CASE
                    WHEN excluded.updated_at >= public.mira_sync_items.updated_at
                         AND (public.mira_sync_items.deleted_at IS NULL OR excluded.updated_at > public.mira_sync_items.deleted_at)
                    THEN v_now
                    ELSE public.mira_sync_items.server_updated_at
                END;
        END LOOP;
    END IF;

    IF jsonb_typeof(p_tombstones) = 'array' THEN
        FOR v_tomb IN SELECT * FROM jsonb_array_elements(p_tombstones)
        LOOP
            v_col := coalesce(v_tomb->>'collection', '');
            v_id := coalesce(v_tomb->>'item_id', '');
            IF v_col = '' OR v_id = '' THEN CONTINUE; END IF;
            BEGIN
                v_ts := LEAST(coalesce((v_tomb->>'deleted_at')::timestamptz, v_now), v_now + interval '2 minutes');
            EXCEPTION WHEN OTHERS THEN
                v_ts := v_now;
            END;

            INSERT INTO public.mira_sync_items (
                user_id, collection, item_id, payload, updated_at, deleted_at, server_updated_at
            )
            VALUES (
                v_uid, v_col, v_id, '{}'::jsonb, v_ts, v_ts, v_now
            )
            ON CONFLICT (user_id, collection, item_id) DO UPDATE SET
                deleted_at = CASE
                    WHEN excluded.deleted_at >= public.mira_sync_items.updated_at
                    THEN GREATEST(coalesce(public.mira_sync_items.deleted_at, '-infinity'::timestamptz), excluded.deleted_at)
                    ELSE public.mira_sync_items.deleted_at
                END,
                server_updated_at = CASE
                    WHEN excluded.deleted_at >= public.mira_sync_items.updated_at
                    THEN v_now
                    ELSE public.mira_sync_items.server_updated_at
                END;
        END LOOP;
    END IF;

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'collection', collection,
                'item_id', item_id,
                'payload', payload,
                'updated_at', updated_at,
                'server_updated_at', server_updated_at
            )
        ),
        '[]'::jsonb
    )
    INTO v_items
    FROM public.mira_sync_items
    WHERE user_id = v_uid
      AND deleted_at IS NULL
      AND (p_since IS NULL OR server_updated_at >= p_since);

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'collection', collection,
                'item_id', item_id,
                'deleted_at', deleted_at
            )
        ),
        '[]'::jsonb
    )
    INTO v_tombs
    FROM public.mira_sync_items
    WHERE user_id = v_uid
      AND deleted_at IS NOT NULL
      AND (p_since IS NULL OR server_updated_at >= p_since);

    RETURN jsonb_build_object(
        'server_time', v_now,
        'items', v_items,
        'tombstones', v_tombs
    );
END;
$$;

REVOKE ALL ON FUNCTION public.mira_sync_merge(jsonb, jsonb, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mira_sync_merge(jsonb, jsonb, timestamptz) TO authenticated;

-- =============================================================================
-- 2) TOPLULUK PROFİLLERİ (@kullanici_adi)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_profiles (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    handle text NOT NULL UNIQUE CHECK (handle ~ '^[a-z0-9_]{3,24}$'),
    display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 48),
    bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 500),
    avatar_color text NOT NULL DEFAULT '#9F82F5',
    avatar_url text NOT NULL DEFAULT '' CHECK (char_length(avatar_url) <= 65000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Mevcut v2.1 kurulumu varsa avatar_url ekle ve bio sınırını 500 karaktere yükselt
ALTER TABLE public.mira_profiles ADD COLUMN IF NOT EXISTS avatar_url text NOT NULL DEFAULT '';
ALTER TABLE public.mira_profiles DROP CONSTRAINT IF EXISTS mira_profiles_bio_check;
ALTER TABLE public.mira_profiles ADD CONSTRAINT mira_profiles_bio_check CHECK (char_length(bio) <= 500);
ALTER TABLE public.mira_profiles DROP CONSTRAINT IF EXISTS mira_profiles_avatar_url_check;
ALTER TABLE public.mira_profiles ADD CONSTRAINT mira_profiles_avatar_url_check CHECK (
    char_length(avatar_url) <= 65000
    AND (avatar_url = '' OR avatar_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$')
);

ALTER TABLE public.mira_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_profiles_select" ON public.mira_profiles;
CREATE POLICY "mira_profiles_select" ON public.mira_profiles
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "mira_profiles_insert" ON public.mira_profiles;
CREATE POLICY "mira_profiles_insert" ON public.mira_profiles
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_profiles_update" ON public.mira_profiles;
CREATE POLICY "mira_profiles_update" ON public.mira_profiles
    FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- =============================================================================
-- 3) KULLANICI FORUMLARI & ÜYELİKLER (Twitter Toplulukları Mantığı)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_forums (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,48}$'),
    name text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 60),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 280),
    category text NOT NULL DEFAULT 'Genel',
    creator_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    is_official boolean NOT NULL DEFAULT false,
    members_count integer NOT NULL DEFAULT 0,
    posts_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mira_forum_members (
    forum_id uuid NOT NULL REFERENCES public.mira_forums(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (forum_id, user_id)
);

ALTER TABLE public.mira_forums ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mira_forum_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_forums_select" ON public.mira_forums;
CREATE POLICY "mira_forums_select" ON public.mira_forums
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "mira_forums_insert" ON public.mira_forums;
CREATE POLICY "mira_forums_insert" ON public.mira_forums
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = creator_id AND is_official = false);

DROP POLICY IF EXISTS "mira_forums_update" ON public.mira_forums;
CREATE POLICY "mira_forums_update" ON public.mira_forums
    FOR UPDATE TO authenticated
    USING (auth.uid() = creator_id AND is_official = false)
    WITH CHECK (auth.uid() = creator_id AND is_official = false);

CREATE OR REPLACE FUNCTION public.mira_forums_guard_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    NEW.members_count := 0;
    NEW.posts_count := 0;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_forums_guard_insert ON public.mira_forums;
CREATE TRIGGER trg_mira_forums_guard_insert BEFORE INSERT ON public.mira_forums
    FOR EACH ROW EXECUTE FUNCTION public.mira_forums_guard_insert();

CREATE OR REPLACE FUNCTION public.mira_forums_guard_update() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF NEW.is_official IS DISTINCT FROM OLD.is_official THEN
            RAISE EXCEPTION 'is_official alani kullanici tarafindan degistirilemez.';
        END IF;
        IF NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
            RAISE EXCEPTION 'creator_id alani degistirilemez.';
        END IF;
        NEW.members_count := OLD.members_count;
        NEW.posts_count := OLD.posts_count;
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_forums_guard_update ON public.mira_forums;
CREATE TRIGGER trg_mira_forums_guard_update BEFORE UPDATE ON public.mira_forums
    FOR EACH ROW EXECUTE FUNCTION public.mira_forums_guard_update();

DROP POLICY IF EXISTS "mira_forums_delete" ON public.mira_forums;
CREATE POLICY "mira_forums_delete" ON public.mira_forums
    FOR DELETE TO authenticated USING (auth.uid() = creator_id AND is_official = false);

DROP POLICY IF EXISTS "mira_forum_members_select" ON public.mira_forum_members;
CREATE POLICY "mira_forum_members_select" ON public.mira_forum_members
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "mira_forum_members_insert" ON public.mira_forum_members;
CREATE POLICY "mira_forum_members_insert" ON public.mira_forum_members
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = user_id
        AND (
            role = 'member'
            OR (
                role = 'owner'
                AND EXISTS (
                    SELECT 1 FROM public.mira_forums f
                    WHERE f.id = mira_forum_members.forum_id
                      AND f.creator_id = auth.uid()
                      AND f.is_official = false
                )
            )
        )
    );

DROP POLICY IF EXISTS "mira_forum_members_delete" ON public.mira_forum_members;
CREATE POLICY "mira_forum_members_delete" ON public.mira_forum_members
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- =============================================================================
-- 4) TWITTER BENZERİ GÖNDERİLER (Ana Akış + Forum Akışı + Yanıtlar + Beğeniler)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    forum_id uuid NULL REFERENCES public.mira_forums(id) ON DELETE CASCADE,
    parent_id uuid NULL REFERENCES public.mira_posts(id) ON DELETE CASCADE,
    content text NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 500),
    likes_count integer NOT NULL DEFAULT 0,
    replies_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mira_posts_created ON public.mira_posts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mira_posts_forum ON public.mira_posts (forum_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mira_posts_parent ON public.mira_posts (parent_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_mira_posts_author ON public.mira_posts (author_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.mira_post_likes (
    post_id uuid NOT NULL REFERENCES public.mira_posts(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, user_id)
);

ALTER TABLE public.mira_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mira_post_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_posts_select" ON public.mira_posts;
CREATE POLICY "mira_posts_select" ON public.mira_posts
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "mira_posts_insert" ON public.mira_posts;
CREATE POLICY "mira_posts_insert" ON public.mira_posts
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = author_id
        AND (
            forum_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.mira_forum_members fm
                WHERE fm.forum_id = mira_posts.forum_id AND fm.user_id = auth.uid()
            )
        )
        AND (
            parent_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.mira_posts parent_post
                WHERE parent_post.id = mira_posts.parent_id
                  AND parent_post.forum_id IS NOT DISTINCT FROM mira_posts.forum_id
            )
        )
    );

DROP POLICY IF EXISTS "mira_posts_delete" ON public.mira_posts;
CREATE POLICY "mira_posts_delete" ON public.mira_posts
    FOR DELETE TO authenticated USING (auth.uid() = author_id);

DROP POLICY IF EXISTS "mira_post_likes_select" ON public.mira_post_likes;
CREATE POLICY "mira_post_likes_select" ON public.mira_post_likes
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "mira_post_likes_insert" ON public.mira_post_likes;
CREATE POLICY "mira_post_likes_insert" ON public.mira_post_likes
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_post_likes_delete" ON public.mira_post_likes;
CREATE POLICY "mira_post_likes_delete" ON public.mira_post_likes
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.mira_posts_guard_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    NEW.likes_count := 0;
    NEW.replies_count := 0;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_posts_guard_insert ON public.mira_posts;
CREATE TRIGGER trg_mira_posts_guard_insert BEFORE INSERT ON public.mira_posts
    FOR EACH ROW EXECUTE FUNCTION public.mira_posts_guard_insert();

CREATE OR REPLACE FUNCTION public.mira_sync_like_count() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.mira_posts SET likes_count = likes_count + 1 WHERE id = NEW.post_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.mira_posts SET likes_count = GREATEST(0, likes_count - 1) WHERE id = OLD.post_id;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_like_count ON public.mira_post_likes;
CREATE TRIGGER trg_mira_like_count AFTER INSERT OR DELETE ON public.mira_post_likes
    FOR EACH ROW EXECUTE FUNCTION public.mira_sync_like_count();

CREATE OR REPLACE FUNCTION public.mira_sync_post_counters() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.parent_id IS NOT NULL THEN
            UPDATE public.mira_posts SET replies_count = replies_count + 1 WHERE id = NEW.parent_id;
        END IF;
        IF NEW.forum_id IS NOT NULL AND NEW.parent_id IS NULL THEN
            UPDATE public.mira_forums SET posts_count = posts_count + 1 WHERE id = NEW.forum_id;
        END IF;
    ELSIF TG_OP = 'DELETE' THEN
        IF OLD.parent_id IS NOT NULL THEN
            UPDATE public.mira_posts SET replies_count = GREATEST(0, replies_count - 1) WHERE id = OLD.parent_id;
        END IF;
        IF OLD.forum_id IS NOT NULL AND OLD.parent_id IS NULL THEN
            UPDATE public.mira_forums SET posts_count = GREATEST(0, posts_count - 1) WHERE id = OLD.forum_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_post_counters ON public.mira_posts;
CREATE TRIGGER trg_mira_post_counters AFTER INSERT OR DELETE ON public.mira_posts
    FOR EACH ROW EXECUTE FUNCTION public.mira_sync_post_counters();

CREATE OR REPLACE FUNCTION public.mira_sync_forum_member_count() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.mira_forums SET members_count = members_count + 1 WHERE id = NEW.forum_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.mira_forums SET members_count = GREATEST(0, members_count - 1) WHERE id = OLD.forum_id;
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_forum_member_count ON public.mira_forum_members;
CREATE TRIGGER trg_mira_forum_member_count AFTER INSERT OR DELETE ON public.mira_forum_members
    FOR EACH ROW EXECUTE FUNCTION public.mira_sync_forum_member_count();

-- =============================================================================
-- 5) ÖZEL MESAJLAŞMA (1'e 1 DM — Yalnızca Gönderen ve Alıcı Okuyabilir)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_dm_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    content text NOT NULL CHECK (char_length(trim(content)) BETWEEN 1 AND 1000),
    read_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mira_dm_no_self CHECK (sender_id <> recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_mira_dm_pair ON public.mira_dm_messages (sender_id, recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mira_dm_recipient ON public.mira_dm_messages (recipient_id, created_at DESC);

ALTER TABLE public.mira_dm_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_dm_select" ON public.mira_dm_messages;
CREATE POLICY "mira_dm_select" ON public.mira_dm_messages
    FOR SELECT TO authenticated USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

-- =============================================================================
-- 5B) KULLANICI ENGELLEME (DM & Topluluk)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_user_blocks (
    blocker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    blocked_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT mira_block_no_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_mira_blocks_blocker ON public.mira_user_blocks (blocker_id);
CREATE INDEX IF NOT EXISTS idx_mira_blocks_blocked ON public.mira_user_blocks (blocked_id);

ALTER TABLE public.mira_user_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_blocks_select_own" ON public.mira_user_blocks;
CREATE POLICY "mira_blocks_select_own" ON public.mira_user_blocks
    FOR SELECT TO authenticated USING (auth.uid() = blocker_id);

DROP POLICY IF EXISTS "mira_blocks_insert_own" ON public.mira_user_blocks;
CREATE POLICY "mira_blocks_insert_own" ON public.mira_user_blocks
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = blocker_id AND blocker_id <> blocked_id);

DROP POLICY IF EXISTS "mira_blocks_delete_own" ON public.mira_user_blocks;
CREATE POLICY "mira_blocks_delete_own" ON public.mira_user_blocks
    FOR DELETE TO authenticated USING (auth.uid() = blocker_id);

-- İki kullanıcı arasında herhangi bir yönde engel olup olmadığını kontrol eden güvenli yardımcı fonksiyon
CREATE OR REPLACE FUNCTION public.mira_is_blocked(uid_a uuid, uid_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.mira_user_blocks
        WHERE (blocker_id = uid_a AND blocked_id = uid_b)
           OR (blocker_id = uid_b AND blocked_id = uid_a)
    );
$$;

REVOKE ALL ON FUNCTION public.mira_is_blocked(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mira_is_blocked(uuid, uuid) TO authenticated;

-- Engellenen kullanıcıların gönderilerini ve engelli gönderilere yanıtı RLS katmanında da engelle
DROP POLICY IF EXISTS "mira_posts_select" ON public.mira_posts;
CREATE POLICY "mira_posts_select" ON public.mira_posts
    FOR SELECT TO authenticated USING (NOT public.mira_is_blocked(auth.uid(), author_id));

DROP POLICY IF EXISTS "mira_posts_insert" ON public.mira_posts;
CREATE POLICY "mira_posts_insert" ON public.mira_posts
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = author_id
        AND (
            forum_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.mira_forum_members fm
                WHERE fm.forum_id = mira_posts.forum_id AND fm.user_id = auth.uid()
            )
        )
        AND (
            parent_id IS NULL
            OR EXISTS (
                SELECT 1 FROM public.mira_posts parent_post
                WHERE parent_post.id = mira_posts.parent_id
                  AND parent_post.forum_id IS NOT DISTINCT FROM mira_posts.forum_id
                  AND NOT public.mira_is_blocked(auth.uid(), parent_post.author_id)
            )
        )
    );

-- DM gönderiminde karşılıklı engel varsa veritabanı düzeyinde engelle
DROP POLICY IF EXISTS "mira_dm_insert" ON public.mira_dm_messages;
CREATE POLICY "mira_dm_insert" ON public.mira_dm_messages
    FOR INSERT TO authenticated WITH CHECK (
        auth.uid() = sender_id
        AND sender_id <> recipient_id
        AND NOT public.mira_is_blocked(auth.uid(), recipient_id)
    );

DROP POLICY IF EXISTS "mira_dm_update_read" ON public.mira_dm_messages;
CREATE POLICY "mira_dm_update_read" ON public.mira_dm_messages
    FOR UPDATE TO authenticated USING (auth.uid() = recipient_id) WITH CHECK (auth.uid() = recipient_id);

-- Alıcı yalnızca read_at alanını işaretleyebilir; mesaj içeriğini veya göndereni değiştiremez
CREATE OR REPLACE FUNCTION public.mira_dm_guard_update() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
       OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
       OR NEW.content IS DISTINCT FROM OLD.content
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Özel mesaj içeriği veya gönderici bilgisi değiştirilemez; yalnızca read_at güncellenebilir.';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_mira_dm_guard_update ON public.mira_dm_messages;
CREATE TRIGGER trg_mira_dm_guard_update BEFORE UPDATE ON public.mira_dm_messages
    FOR EACH ROW EXECUTE FUNCTION public.mira_dm_guard_update();

DROP POLICY IF EXISTS "mira_dm_delete_own" ON public.mira_dm_messages;
CREATE POLICY "mira_dm_delete_own" ON public.mira_dm_messages
    FOR DELETE TO authenticated USING (auth.uid() = sender_id);

-- =============================================================================
-- 6) TOPLULUK GÜVENLİK / ŞİKAYET BİLDİRİMİ
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_community_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    post_id uuid NULL REFERENCES public.mira_posts(id) ON DELETE CASCADE,
    reason text NOT NULL CHECK (char_length(trim(reason)) BETWEEN 3 AND 240),
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mira_community_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_reports_insert" ON public.mira_community_reports;
CREATE POLICY "mira_reports_insert" ON public.mira_community_reports
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = reporter_id);

DROP POLICY IF EXISTS "mira_reports_select_own" ON public.mira_community_reports;
CREATE POLICY "mira_reports_select_own" ON public.mira_community_reports
    FOR SELECT TO authenticated USING (auth.uid() = reporter_id);

-- =============================================================================
-- 7) DİNAMİK MAKALELER TABLOSU (Opsiyonel: Yeni makale eklemek için)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_articles (
    id text PRIMARY KEY,
    title text NOT NULL,
    era text NOT NULL DEFAULT 'current',
    category text NOT NULL DEFAULT 'Nörobilim',
    year integer NOT NULL DEFAULT 2026,
    authors text NOT NULL DEFAULT '',
    journal text NOT NULL DEFAULT '',
    read_minutes integer NOT NULL DEFAULT 3,
    summary_30s text NOT NULL,
    body text NOT NULL,
    daily_takeaway text NOT NULL DEFAULT '',
    source_url text NOT NULL DEFAULT '',
    published_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mira_articles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mira_articles_public_read" ON public.mira_articles;
CREATE POLICY "mira_articles_public_read" ON public.mira_articles
    FOR SELECT TO anon, authenticated USING (true);

-- Başlangıç Resmi Forumları
INSERT INTO public.mira_forums (slug, name, description, category, is_official) VALUES
    ('genel-deneyim', 'DEHB Günlüğü & Deneyimler', 'Günlük hayatta yaşadığın DEHB deneyimlerini, zorluklarını ve küçük zaferlerini paylaş.', 'Genel', true),
    ('odak-ve-ders', 'Odak, Ders & Üniversite', 'Sınav hazırlığı, erteleme döngüsünü kırma, çalışma sistemleri ve odak taktikleri.', 'Odak & Ders', true),
    ('is-ve-kariyer', 'İş Hayatı & Yürütücü İşlev', 'İş yerinde zaman yönetimi, toplantı takibi, tükenmişlik ve kariyer stratejileri.', 'İş & Kariyer', true),
    ('tedavi-ve-terapi', 'Tedavi & Psikoterapi Deneyimleri', 'Psikiyatri süreci ve terapi deneyimleri. Not: Doz/ilaç tavsiyesi yasaktır, yalnızca deneyim paylaşılır.', 'Tedavi & Terapi', true),
    ('aile-ve-iliskiler', 'Aile, İlişkiler & Sosyal Hayat', 'Reddedilme duyarlılığı, iletişim, arkadaşlıklar ve aile içi anlayış üzerine sohbetler.', 'İlişkiler', true)
ON CONFLICT (slug) DO NOTHING;

-- =============================================================================
-- 8) KULLANICI HATA BİLDİRİMİ & ÖZELLİK İSTEĞİ RAPORLARI (4 Platform)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_feedback_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
    kind text NOT NULL DEFAULT 'bug' CHECK (kind IN ('bug', 'feature', 'other')),
    subject text NOT NULL CHECK (char_length(trim(subject)) BETWEEN 3 AND 120),
    message text NOT NULL CHECK (char_length(trim(message)) BETWEEN 8 AND 2000),
    contact_info text NOT NULL DEFAULT '' CHECK (char_length(contact_info) <= 120),
    platform text NOT NULL DEFAULT 'web' CHECK (char_length(platform) <= 32),
    app_version text NOT NULL DEFAULT '' CHECK (char_length(app_version) <= 32),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mira_feedback_created
    ON public.mira_feedback_reports (created_at DESC);

ALTER TABLE public.mira_feedback_reports ENABLE ROW LEVEL SECURITY;

-- Hem oturum açmış hem misafir kullanıcılar doğrudan geliştiriciye rapor/istek gönderebilir
DROP POLICY IF EXISTS "mira_feedback_insert_any" ON public.mira_feedback_reports;
CREATE POLICY "mira_feedback_insert_any" ON public.mira_feedback_reports
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = user_id);

-- Diğer kullanıcıların raporları ve iletişim bilgileri gizlidir; geliştirici Supabase panelinden tümünü görür
DROP POLICY IF EXISTS "mira_feedback_select_own" ON public.mira_feedback_reports;
CREATE POLICY "mira_feedback_select_own" ON public.mira_feedback_reports
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

-- =============================================================================
-- 9) GİZLİ KULLANICI ADI TABLOSU (Diğer İnsanlara Kesinlikle Gözükmez — Sıkı RLS)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.mira_private_accounts (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    private_username text NOT NULL UNIQUE CHECK (private_username ~ '^[a-z0-9_.-]{3,30}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mira_private_accounts ENABLE ROW LEVEL SECURITY;

-- Yalnızca hesabın sahibi kendi gizli kullanıcı adını okuyabilir/yazabilir; başka kimse göremez!
DROP POLICY IF EXISTS "mira_private_accounts_select_own" ON public.mira_private_accounts;
CREATE POLICY "mira_private_accounts_select_own" ON public.mira_private_accounts
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_private_accounts_insert_own" ON public.mira_private_accounts;
CREATE POLICY "mira_private_accounts_insert_own" ON public.mira_private_accounts
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "mira_private_accounts_update_own" ON public.mira_private_accounts;
CREATE POLICY "mira_private_accounts_update_own" ON public.mira_private_accounts
    FOR UPDATE TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);


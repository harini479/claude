-- Create the hrag_chats table
CREATE TABLE IF NOT EXISTS public.hrag_chats (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New Chat',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable RLS for chats
ALTER TABLE public.hrag_chats ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage their own chats" ON public.hrag_chats
    FOR ALL USING (auth.uid() = user_id);

-- Create the hrag_messages table
CREATE TABLE IF NOT EXISTS public.hrag_messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    chat_id UUID NOT NULL REFERENCES public.hrag_chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'bot')),
    content TEXT NOT NULL,
    sources JSONB,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable RLS for messages
ALTER TABLE public.hrag_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can manage messages in their chats" ON public.hrag_messages
    FOR ALL USING (
        EXISTS (
            SELECT 1 FROM public.hrag_chats
            WHERE hrag_chats.id = hrag_messages.chat_id
            AND hrag_chats.user_id = auth.uid()
        )
    );

import React, { createContext, useState, useEffect, ReactNode } from "react";

/* ---------------- TYPES ---------------- */

export interface SearchInfo {
  stages: string[];
  query: string;
  urls: string[];
  error?: string;
}

interface Message {
  id: number;
  sender: "user" | "bot";
  content: string;
  searchInfo?: SearchInfo;
  timestamp: Date;
}

interface ChatBotContextProps {
  messages: Message[];
  inputText: string;
  setInputText: React.Dispatch<React.SetStateAction<string>>;
  sendMessage: () => void;
  chatOpen: boolean;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isLoading: boolean;
  darkMode: boolean;
  setDarkMode: React.Dispatch<React.SetStateAction<boolean>>;
  menuOpen: boolean;
  setMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  showEmojiPicker: boolean;
  setShowEmojiPicker: React.Dispatch<React.SetStateAction<boolean>>;
  addEmojiToInput: (emoji: { native: string }) => void;
  exportConversation: () => void;
  formatTimestamp: (timestamp: Date) => string;
}

/* ---------------- INITIAL ---------------- */

const initialMessages: Message[] = [
  {
    id: 1,
    sender: "bot",
    content: "Hello! How can I assist you today?",
    timestamp: new Date(),
  },
];

export const ChatBotContext = createContext<ChatBotContextProps | undefined>(
  undefined
);

interface ChatBotProviderProps {
  children: ReactNode;
}

/* ---------------- PROVIDER ---------------- */

export const ChatBotProvider: React.FC<ChatBotProviderProps> = ({
  children,
}) => {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [inputText, setInputText] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [checkpointId, setCheckpointId] = useState<string | null>(null);

  /* ---------------- DARK MODE ---------------- */

  useEffect(() => {
    document.body.classList.toggle("dark-mode", darkMode);
  }, [darkMode]);

  /* ---------------- SEND MESSAGE ---------------- */

  const sendMessage = async () => {
    if (!inputText.trim()) return;

    const newMessageId =
      messages.length > 0
        ? Math.max(...messages.map((m) => m.id)) + 1
        : 1;

    const userMessage: Message = {
      id: newMessageId,
      sender: "user",
      content: inputText,
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputText("");
    setIsLoading(true);

    try {
      const formData = new FormData();
      formData.append("message", inputText);
      if (checkpointId) {
        formData.append("thread_id", checkpointId);
      }

      const response = await fetch(
        `${process.env.REACT_APP_API_URL}/api/chat`,
        { method: "POST", body: formData }
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const reader = response.body?.getReader();
      if (!reader) return;

      const decoder = new TextDecoder("utf-8");

      let buffer = "";
      let streamedContent = "";
      let aiResponseId: number | null = null;

      let searchData: SearchInfo | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split("\n\n");

        for (let i = 0; i < parts.length - 1; i++) {
          const line = parts[i].replace("data: ", "").trim();
          if (!line) continue;

          try {
            const data = JSON.parse(line);

            switch (data.type) {
              case "checkpoint":
                setCheckpointId(data.checkpoint_id);
                break;

              case "content": {
                streamedContent += data.content;

                setMessages((prev) => {
                  if (!aiResponseId) {
                    aiResponseId = Date.now();
                    return [
                      ...prev,
                      {
                        id: aiResponseId,
                        sender: "bot",
                        content: streamedContent,
                        timestamp: new Date(),
                      },
                    ];
                  }

                  return prev.map((msg) =>
                    msg.id === aiResponseId
                      ? { ...msg, content: streamedContent }
                      : msg
                  );
                });

                break;
              }

              case "search_start": {
                searchData = {
                  stages: ["searching"],
                  query: data.query || "",
                  urls: [],
                };

                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === aiResponseId
                      ? { ...msg, searchInfo: searchData! }
                      : msg
                  )
                );
                break;
              }

              case "search_results": {
                const urls =
                  typeof data.urls === "string"
                    ? JSON.parse(data.urls)
                    : data.urls;

                searchData = {
                  stages: [...(data?.stages || []), "reading"],
                  query: data?.query || "",
                  urls,
                };

                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === aiResponseId
                      ? { ...msg, searchInfo: searchData! }
                      : msg
                  )
                );
                break;
              }

              case "search_error": {
                searchData = {
                  stages: [...(data?.stages || []), "error"],
                  query: data?.query || "",
                  urls: [],
                  error: data.error,
                };

                setMessages((prev) =>
                  prev.map((msg) =>
                    msg.id === aiResponseId
                      ? { ...msg, searchInfo: searchData! }
                      : msg
                  )
                );
                break;
              }

              case "end": {
                if (searchData) {
                  const finalSearch = {
                    ...searchData,
                    stages: [...searchData.stages, "writing"],
                  };

                  setMessages((prev) =>
                    prev.map((msg) =>
                      msg.id === aiResponseId
                        ? { ...msg, searchInfo: finalSearch }
                        : msg
                    )
                  );
                }

                setIsLoading(false);
                break;
              }
            }
          } catch (err) {
            console.error("SSE parse error:", err);
          }
        }

        buffer = parts[parts.length - 1];
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          sender: "bot",
          content: "Sorry, something went wrong.",
          timestamp: new Date(),
        },
      ]);
      setIsLoading(false);
    }
  };

  /* ---------------- UI HELPERS ---------------- */

  const formatTimestamp = (timestamp: Date): string => {
    const now = new Date();
    const isToday =
      timestamp.toDateString() === now.toDateString();

    return timestamp.toLocaleString([], isToday
      ? { hour: "2-digit", minute: "2-digit" }
      : { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
    );
  };

  const addEmojiToInput = (emoji: { native: string }) => {
    setInputText((prev) => prev + emoji.native);
    setShowEmojiPicker(false);
  };

  const exportConversation = () => {
    const text = messages
      .map(
        (m) =>
          `${formatTimestamp(m.timestamp)} - ${m.sender}: ${m.content}`
      )
      .join("\n");

    const blob = new Blob([text], { type: "text/plain" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = `chat-${Date.now()}.txt`;
    a.click();

    URL.revokeObjectURL(url);
  };

  /* ---------------- PROVIDER ---------------- */

  return (
    <ChatBotContext.Provider
      value={{
        messages,
        inputText,
        setInputText,
        sendMessage,
        chatOpen,
        setChatOpen,
        isLoading,
        darkMode,
        setDarkMode,
        menuOpen,
        setMenuOpen,
        showEmojiPicker,
        setShowEmojiPicker,
        addEmojiToInput,
        exportConversation,
        formatTimestamp,
      }}
    >
      {children}
    </ChatBotContext.Provider>
  );
};
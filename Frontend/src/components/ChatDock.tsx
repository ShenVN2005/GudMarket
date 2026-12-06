import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import * as signalR from '@microsoft/signalr';
import {
  MessageCircle,
  X,
  Minus,
  Send,
  ImagePlus,
  ChevronLeft,
  CheckCheck,
  Loader2,
  ShoppingBag,
} from 'lucide-react';
import type { ChatConversation, ChatMessage, User } from '../api/types';
import { formatCurrency, PRODUCT_STATUS_LABELS, ORDER_STATUS_LABELS } from '../api/types';
import { API_ORIGIN, apiClient, ensureFreshAccessToken } from '../api/client';
import { useFeedback } from './ui/feedback-context';

interface ChatDockProps {
  currentUser: User | null;
  openProductRequest: { productId: string; nonce: number } | null;
  onBuyProductById: (productId: string) => void;
}

function resolveChatMediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('/uploads/')) return `${API_ORIGIN}${url}`;
  return url;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  return sameDay
    ? date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

export const ChatDock: React.FC<ChatDockProps> = ({
  currentUser,
  openProductRequest,
  onBuyProductById,
}) => {
  const feedback = useFeedback();
  const [isOpen, setIsOpen] = useState(false);
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<Record<string, ChatMessage[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<string, boolean>>({});
  const [typingByConv, setTypingByConv] = useState<Record<string, boolean>>({});
  const [isLoadingConvs, setIsLoadingConvs] = useState(false);
  const [isLoadingMsgs, setIsLoadingMsgs] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isUploadingImg, setIsUploadingImg] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [hubStatus, setHubStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>('disconnected');

  const hubRef = useRef<signalR.HubConnection | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const isOpenRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const typingStopTimerRef = useRef<number | null>(null);
  const remoteTypingClearRef = useRef<Record<string, number>>({});
  const lastTypingSentAtRef = useRef<number>(0);
  const handledRequestNonceRef = useRef<number>(0);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const scrollToBottom = useCallback(() => {
    window.requestAnimationFrame(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    });
  }, []);

  const loadConversations = useCallback(async () => {
    if (!currentUser) return;
    setIsLoadingConvs(true);
    try {
      const list = await apiClient.getConversations();
      setConversations(list);
    } catch {
      // ignore transient errors
    } finally {
      setIsLoadingConvs(false);
    }
  }, [currentUser]);

  const loadMessages = useCallback(
    async (convId: string, before?: string) => {
      setIsLoadingMsgs(true);
      try {
        const res = await apiClient.getConversationMessages(convId, before, 50);
        setMessagesByConv((prev) => {
          const existing = prev[convId] || [];
          const merged = before ? [...res.items, ...existing] : res.items;
          const deduped = Array.from(new Map(merged.map((m) => [m.id, m])).values());
          return { ...prev, [convId]: deduped };
        });
        setHasMoreByConv((prev) => ({ ...prev, [convId]: res.hasMore }));
        if (!before) scrollToBottom();
      } catch (err) {
        feedback.error(err instanceof Error ? err.message : 'Không thể tải tin nhắn');
      } finally {
        setIsLoadingMsgs(false);
      }
    },
    [feedback, scrollToBottom]
  );

  const markRead = useCallback(async (convId: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === convId && c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c))
    );
    try {
      if (hubRef.current?.state === signalR.HubConnectionState.Connected) {
        await hubRef.current.invoke('MarkAsRead', convId);
      } else {
        await apiClient.markConversationRead(convId);
      }
    } catch {
      // ignore
    }
  }, []);

  const selectConversation = useCallback(
    async (convId: string) => {
      setActiveConvId(convId);
      if (!messagesByConv[convId]) {
        await loadMessages(convId);
      } else {
        scrollToBottom();
      }
      await markRead(convId);
    },
    [loadMessages, markRead, messagesByConv, scrollToBottom]
  );

  // Initial load + SignalR connection lifecycle per logged-in user
  useEffect(() => {
    if (!currentUser) return;

    let disposed = false;
    apiClient
      .getConversations()
      .then((list) => {
        if (!disposed) setConversations(list);
      })
      .catch(() => {});

    const connection = new signalR.HubConnectionBuilder()
      .withUrl(`${API_ORIGIN}/hubs/chat`, {
        accessTokenFactory: () => ensureFreshAccessToken(),
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000])
      .configureLogging(signalR.LogLevel.Warning)
      .build();

    connection.on('ReceiveMessage', (msg: ChatMessage) => {
      if (disposed) return;

      setMessagesByConv((prev) => {
        const list = prev[msg.conversationId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [msg.conversationId]: [...list, msg] };
      });

      const isFromOther = msg.senderId !== currentUser.id;
      const isCurrentlyViewing =
        isOpenRef.current && activeConvIdRef.current === msg.conversationId;

      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === msg.conversationId);
        if (idx === -1) {
          void loadConversations();
          return prev;
        }
        const target = prev[idx];
        const updated: ChatConversation = {
          ...target,
          lastMessagePreview: msg.content?.trim() || (msg.imageUrl ? '[Hình ảnh]' : ''),
          lastMessageAt: msg.createdAt,
          unreadCount:
            isFromOther && !isCurrentlyViewing ? target.unreadCount + 1 : isCurrentlyViewing ? 0 : target.unreadCount,
        };
        return [updated, ...prev.filter((c) => c.id !== msg.conversationId)];
      });

      if (isCurrentlyViewing) {
        scrollToBottom();
        if (isFromOther) {
          void markRead(msg.conversationId);
        }
      }
    });

    connection.on(
      'MessagesRead',
      (payload: { conversationId: string; readerId: string; readAt: string }) => {
        if (disposed || payload.readerId === currentUser.id) return;
        setMessagesByConv((prev) => {
          const list = prev[payload.conversationId];
          if (!list) return prev;
          return {
            ...prev,
            [payload.conversationId]: list.map((m) =>
              m.senderId === currentUser.id && !m.readAt ? { ...m, readAt: payload.readAt } : m
            ),
          };
        });
      }
    );

    connection.on(
      'UserTyping',
      (payload: { conversationId: string; userId: string; isTyping: boolean }) => {
        if (disposed || payload.userId === currentUser.id) return;
        setTypingByConv((prev) => ({ ...prev, [payload.conversationId]: payload.isTyping }));

        const existingTimer = remoteTypingClearRef.current[payload.conversationId];
        if (existingTimer) window.clearTimeout(existingTimer);

        if (payload.isTyping) {
          remoteTypingClearRef.current[payload.conversationId] = window.setTimeout(() => {
            setTypingByConv((prev) => ({ ...prev, [payload.conversationId]: false }));
          }, 3500);
        }
      }
    );

    connection.onreconnecting(() => {
      if (!disposed) setHubStatus('reconnecting');
    });
    connection.onreconnected(() => {
      if (!disposed) {
        setHubStatus('connected');
        void loadConversations();
      }
    });
    connection.onclose(() => {
      if (!disposed) setHubStatus('disconnected');
    });

    hubRef.current = connection;
    connection
      .start()
      .then(() => {
        if (!disposed) setHubStatus('connected');
      })
      .catch(() => {
        if (!disposed) setHubStatus('disconnected');
      });

    return () => {
      disposed = true;
      hubRef.current = null;
      void connection.stop();
    };
  }, [currentUser, loadConversations, markRead, scrollToBottom]);

  // Open specific product conversation when user clicks "Chat với người bán"
  useEffect(() => {
    if (!currentUser || !openProductRequest) return;
    if (handledRequestNonceRef.current === openProductRequest.nonce) return;
    handledRequestNonceRef.current = openProductRequest.nonce;

    let cancelled = false;
    (async () => {
      try {
        const conv = await apiClient.startConversation(openProductRequest.productId);
        if (cancelled) return;
        setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
        setIsOpen(true);
        await selectConversation(conv.id);
      } catch (err) {
        if (!cancelled) {
          feedback.error(err instanceof Error ? err.message : 'Không thể mở khung chat');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentUser, openProductRequest, selectConversation, feedback]);

  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations]
  );

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  const activeMessages = useMemo(
    () => (activeConvId ? messagesByConv[activeConvId] || [] : []),
    [messagesByConv, activeConvId]
  );

  const lastOwnReadMessageId = useMemo(() => {
    if (!currentUser) return null;
    for (let i = activeMessages.length - 1; i >= 0; i--) {
      if (activeMessages[i].senderId === currentUser.id && activeMessages[i].readAt) {
        return activeMessages[i].id;
      }
    }
    return null;
  }, [activeMessages, currentUser]);

  const emitTyping = useCallback((convId: string, isTyping: boolean) => {
    if (hubRef.current?.state !== signalR.HubConnectionState.Connected) return;
    void hubRef.current.invoke('SendTyping', convId, isTyping).catch(() => {});
  }, []);

  const handleDraftChange = (val: string) => {
    setDraftText(val);
    if (!activeConvId) return;

    const now = Date.now();
    if (val.trim().length > 0 && now - lastTypingSentAtRef.current > 1500) {
      lastTypingSentAtRef.current = now;
      emitTyping(activeConvId, true);
    }

    if (typingStopTimerRef.current) window.clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = window.setTimeout(() => {
      emitTyping(activeConvId, false);
    }, 2200);
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConvId || isSending) return;
    const content = draftText.trim();
    if (!content) return;

    setIsSending(true);
    setDraftText('');
    emitTyping(activeConvId, false);
    try {
      const msg = await apiClient.sendChatMessage(activeConvId, { content });
      setMessagesByConv((prev) => {
        const list = prev[activeConvId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [activeConvId]: [...list, msg] };
      });
      scrollToBottom();
    } catch (err) {
      setDraftText(content);
      feedback.error(err instanceof Error ? err.message : 'Gửi tin nhắn thất bại');
    } finally {
      setIsSending(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeConvId) return;

    setIsUploadingImg(true);
    try {
      const uploaded = await apiClient.uploadFile(file, 'chat');
      const msg = await apiClient.sendChatMessage(activeConvId, { imageUrl: uploaded.relativeUrl });
      setMessagesByConv((prev) => {
        const list = prev[activeConvId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [activeConvId]: [...list, msg] };
      });
      scrollToBottom();
    } catch (err) {
      feedback.error(err instanceof Error ? err.message : 'Tải ảnh lên thất bại');
    } finally {
      setIsUploadingImg(false);
    }
  };

  const handleToggleOpen = () => {
    const next = !isOpen;
    setIsOpen(next);
    if (next) {
      void loadConversations();
      if (activeConvId) {
        void markRead(activeConvId);
      }
    }
  };

  if (!currentUser) return null;

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={handleToggleOpen}
        className="fixed bottom-5 right-5 z-40 h-12 px-4 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white shadow-lg border border-emerald-600/40 inline-flex items-center gap-2 text-sm font-semibold transition-all cursor-pointer"
        aria-label="Mở khung chat"
      >
        <MessageCircle className="w-5 h-5" aria-hidden="true" />
        <span>Chat</span>
        {totalUnread > 0 && (
          <span className="min-w-5 h-5 px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums">
            {totalUnread > 99 ? '99+' : totalUnread}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      className="fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-50 w-[min(95vw,740px)] h-[min(80vh,540px)] bg-white rounded-2xl shadow-2xl border border-zinc-200 flex flex-col overflow-hidden"
      role="dialog"
      aria-label="Tin nhắn GudMarket"
    >
      {/* Top Bar */}
      <div className="h-12 px-4 bg-emerald-700 text-white flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
          <span className="font-semibold text-sm truncate">Tin nhắn GudMarket</span>
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              hubStatus === 'connected'
                ? 'bg-emerald-300'
                : hubStatus === 'reconnecting'
                  ? 'bg-amber-300'
                  : 'bg-zinc-400'
            }`}
            title={
              hubStatus === 'connected'
                ? 'Đang kết nối realtime'
                : hubStatus === 'reconnecting'
                  ? 'Đang kết nối lại...'
                  : 'Mất kết nối realtime'
            }
          />
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="w-7 h-7 rounded-md hover:bg-emerald-800/80 inline-flex items-center justify-center cursor-pointer"
            aria-label="Thu nhỏ khung chat"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="w-7 h-7 rounded-md hover:bg-emerald-800/80 inline-flex items-center justify-center cursor-pointer"
            aria-label="Đóng khung chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body: 2 Columns */}
      <div className="flex-1 min-h-0 flex">
        {/* Left Column: Conversations List */}
        <div
          className={`${
            activeConv ? 'hidden sm:flex' : 'flex'
          } w-full sm:w-[240px] border-r border-zinc-200 flex-col bg-zinc-50/70 min-h-0`}
        >
          <div className="px-3 py-2 border-b border-zinc-200/80 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 flex items-center justify-between">
            <span>Hội thoại ({conversations.length})</span>
            {isLoadingConvs && <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-400" />}
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-zinc-200/60">
            {conversations.length === 0 ? (
              <div className="p-5 text-center text-xs text-zinc-500 space-y-1.5">
                <MessageCircle className="w-7 h-7 mx-auto text-zinc-300" aria-hidden="true" />
                <p>Chưa có cuộc trò chuyện nào.</p>
                <p className="text-[11px] text-zinc-400">
                  Mở trang sản phẩm và bấm &ldquo;Chat với người bán&rdquo; để bắt đầu.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isSelected = conv.id === activeConvId;
                const thumb = resolveChatMediaUrl(conv.productImageUrl);
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => void selectConversation(conv.id)}
                    className={`w-full text-left px-3 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-emerald-50/90' : 'hover:bg-white'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-lg bg-zinc-200 overflow-hidden flex-shrink-0 border border-zinc-200/70">
                      {thumb ? (
                        <img src={thumb} alt={conv.productTitle} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-400">
                          <ShoppingBag className="w-4 h-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-zinc-900 truncate">
                          {conv.otherUserName}
                        </span>
                        <span className="text-[10px] text-zinc-400 flex-shrink-0 tabular-nums">
                          {formatShortTime(conv.lastMessageAt)}
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-700 font-medium truncate">
                        {conv.productTitle}
                      </p>
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-[11px] text-zinc-500 truncate">
                          {conv.lastMessagePreview || 'Bắt đầu trao đổi...'}
                        </p>
                        {conv.unreadCount > 0 && (
                          <span className="min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold inline-flex items-center justify-center flex-shrink-0 tabular-nums">
                            {conv.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Active Conversation */}
        <div className={`${activeConv ? 'flex' : 'hidden sm:flex'} flex-1 flex-col min-w-0 min-h-0 bg-white`}>
          {!activeConv ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-zinc-400 space-y-2">
              <MessageCircle className="w-10 h-10 text-zinc-200" aria-hidden="true" />
              <p className="text-sm font-medium text-zinc-500">Chọn một cuộc trò chuyện để nhắn tin</p>
            </div>
          ) : (
            <>
              {/* Mobile back + Partner header + Pinned Product Summary Card */}
              <div className="border-b border-zinc-200/80 bg-zinc-50/50 flex-shrink-0">
                <div className="px-3 py-2 flex items-center gap-2 border-b border-zinc-200/60">
                  <button
                    type="button"
                    onClick={() => setActiveConvId(null)}
                    className="sm:hidden w-7 h-7 rounded-md hover:bg-zinc-200/70 inline-flex items-center justify-center text-zinc-700 cursor-pointer"
                    aria-label="Quay lại danh sách"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="w-7 h-7 rounded-full bg-zinc-900 text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                    {activeConv.otherUserName.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-zinc-900 truncate">
                      {activeConv.otherUserName}
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      {currentUser.id === activeConv.buyerId ? 'Người bán' : 'Người mua'}
                    </p>
                  </div>
                </div>

                {/* Product Summary Card */}
                <div className="px-3 py-2 flex items-center gap-2.5 bg-white">
                  <div className="w-10 h-10 rounded-md bg-zinc-100 overflow-hidden flex-shrink-0 border border-zinc-200/70">
                    {resolveChatMediaUrl(activeConv.productImageUrl) ? (
                      <img
                        src={resolveChatMediaUrl(activeConv.productImageUrl)}
                        alt={activeConv.productTitle}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-400">
                        <ShoppingBag className="w-4 h-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-zinc-900 truncate">{activeConv.productTitle}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="text-xs font-bold text-amber-700 tabular-nums">
                        {formatCurrency(activeConv.productPrice)}
                      </span>
                      {activeConv.activeOrderStatus && ORDER_STATUS_LABELS[activeConv.activeOrderStatus as keyof typeof ORDER_STATUS_LABELS] ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70 font-medium truncate">
                          {ORDER_STATUS_LABELS[activeConv.activeOrderStatus as keyof typeof ORDER_STATUS_LABELS].label}
                        </span>
                      ) : (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                            PRODUCT_STATUS_LABELS[activeConv.productStatus]?.badgeClass || 'bg-zinc-100 text-zinc-600'
                          }`}
                        >
                          {PRODUCT_STATUS_LABELS[activeConv.productStatus]?.label || activeConv.productStatus}
                        </span>
                      )}
                    </div>
                  </div>
                  {activeConv.productStatus === 'AVAILABLE' && currentUser.id !== activeConv.sellerId && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        onBuyProductById(activeConv.productId);
                      }}
                      className="h-8 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex-shrink-0 transition-colors cursor-pointer"
                    >
                      Mua ngay
                    </button>
                  )}
                </div>
              </div>

              {/* Messages Scroll Area */}
              <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 bg-zinc-50/40">
                {hasMoreByConv[activeConv.id] && (
                  <div className="text-center">
                    <button
                      type="button"
                      disabled={isLoadingMsgs}
                      onClick={() => {
                        const oldest = activeMessages[0]?.createdAt;
                        if (oldest) void loadMessages(activeConv.id, oldest);
                      }}
                      className="text-[11px] font-medium text-emerald-700 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {isLoadingMsgs ? 'Đang tải...' : 'Tải tin nhắn cũ hơn'}
                    </button>
                  </div>
                )}

                {activeMessages.length === 0 && !isLoadingMsgs && (
                  <p className="text-center text-xs text-zinc-400 py-6">
                    Hãy gửi lời chào để hỏi thêm thông tin sản phẩm.
                  </p>
                )}

                {activeMessages.map((m) => {
                  const isMine = m.senderId === currentUser.id;
                  const imgSrc = resolveChatMediaUrl(m.imageUrl);
                  const showReadReceipt = isMine && m.id === lastOwnReadMessageId;
                  return (
                    <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[78%] rounded-2xl px-3 py-2 text-xs leading-relaxed space-y-1.5 ${
                          isMine
                            ? 'bg-emerald-700 text-white rounded-br-sm'
                            : 'bg-zinc-100 text-zinc-900 border border-zinc-200/70 rounded-bl-sm'
                        }`}
                      >
                        {imgSrc && (
                          <a href={imgSrc} target="_blank" rel="noreferrer" className="block">
                            <img
                              src={imgSrc}
                              alt="Ảnh đính kèm"
                              className="max-w-[210px] max-h-[210px] rounded-lg object-cover border border-black/10"
                            />
                          </a>
                        )}
                        {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                      </div>
                      <div className="mt-0.5 px-1 flex items-center gap-1 text-[10px] text-zinc-400 tabular-nums">
                        <span>{formatShortTime(m.createdAt)}</span>
                        {showReadReceipt && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 font-medium">
                            <CheckCheck className="w-3 h-3" aria-hidden="true" />
                            <span>Đã xem</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                {typingByConv[activeConv.id] && (
                  <div className="flex items-start">
                    <span className="px-3 py-1.5 rounded-2xl rounded-bl-sm bg-zinc-100 border border-zinc-200/70 text-[11px] text-zinc-500 italic">
                      {activeConv.otherUserName} đang nhập...
                    </span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSendText}
                className="p-2.5 border-t border-zinc-200 bg-white flex items-center gap-2 flex-shrink-0"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleImagePick}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploadingImg}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-9 h-9 rounded-lg border border-zinc-200 hover:bg-zinc-100 text-zinc-600 inline-flex items-center justify-center flex-shrink-0 disabled:opacity-50 cursor-pointer"
                  title="Gửi hình ảnh"
                  aria-label="Gửi hình ảnh"
                >
                  {isUploadingImg ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImagePlus className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  placeholder="Nhập tin nhắn..."
                  maxLength={2000}
                  className="flex-1 h-9 px-3 rounded-lg border border-zinc-200 bg-zinc-50 focus:bg-white focus:outline-none focus:border-emerald-600 text-xs text-zinc-900"
                />
                <button
                  type="submit"
                  disabled={isSending || !draftText.trim()}
                  className="h-9 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-zinc-200 disabled:text-zinc-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 flex-shrink-0 transition-colors cursor-pointer"
                  aria-label="Gửi tin nhắn"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Gửi</span>
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

import { useEffect, useRef, useState } from 'react';
import {
  Send,
  ShoppingBag,
  Sparkles,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  User as UserIcon,
  LogOut,
  Trash2,
  Plus,
  Minus,
  Users,
  ChevronDown,
  ChevronRight,
  Clock,
  CheckCircle2,
  Wrench,
  AlertTriangle,
} from 'lucide-react';
import { api } from './api';
import { GroupOrderView } from './components/GroupOrderView';
import type { CartView, ChatMessage, Diet, OrderRecord, ToolTrace, User } from './types';

const ALLERGEN_OPTIONS = ['peanut', 'dairy', 'shellfish', 'gluten', 'soy', 'tree_nut', 'egg'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

function getMealGreeting(): { slot: string; chips: string[] } {
  const istHour = (new Date().getUTCHours() + 5.5) % 24;
  if (istHour >= 6 && istHour < 11) {
    return {
      slot: 'Good Morning',
      chips: [
        'Light South Indian breakfast under ₹250',
        'High-rated healthy breakfast nearby',
        'Bhai kuch garma-garam dosa mangwa de',
      ],
    };
  }
  if (istHour >= 11 && istHour < 16) {
    return {
      slot: 'Lunch Time',
      chips: [
        'Order something spicy under ₹300 arriving in 30 mins',
        'Light lunch under ₹350',
        'Order my usual',
      ],
    };
  }
  if (istHour >= 16 && istHour < 19) {
    return {
      slot: 'Evening Cravings',
      chips: [
        'Street food snacks under ₹250',
        'Bhai kuch spicy chatpata mangwa de 300 ke andar',
        'Desserts under ₹300',
      ],
    };
  }
  return {
    slot: 'Dinner Time',
    chips: [
      'Order something spicy under ₹300 arriving in 30 mins',
      'Biryani under ₹400',
      'Bhai kuch spicy veg mangwa de 300 ke andar',
    ],
  };
}

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const initialGroup = params.get('group');
  const [groupCodeRoute, setGroupCodeRoute] = useState<string | null>(initialGroup);

  const [user, setUser] = useState<User | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('demo@twiggy.in');
  const [password, setPassword] = useState('twiggy123');
  const [name, setName] = useState('');
  const [authError, setAuthError] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'cart' | 'orders'>('cart');
  const [showProfile, setShowProfile] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [shareCode, setShareCode] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  const refreshData = async () => {
    try {
      const [{ cart: c }, { orders: o }] = await Promise.all([api.getCart(), api.listOrders()]);
      setCart(c);
      setOrders(o);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('twiggy_token');
    if (!token) return;
    api
      .me()
      .then((res) => {
        setUser(res.user);
        refreshData();
      })
      .catch(() => localStorage.removeItem('twiggy_token'));
  }, []);

  // G3: Live order status SSE stream
  useEffect(() => {
    if (!user) return;
    const token = localStorage.getItem('twiggy_token');
    if (!token) return;
    const es = new EventSource(`/api/commerce/events?token=${encodeURIComponent(token)}`);
    es.addEventListener('order_status', (ev) => {
      try {
        const data = JSON.parse(ev.data) as {
          order_id: string;
          status: OrderRecord['status'];
          timestamp: string;
        };
        refreshData();
        setMessages((prev) => [
          ...prev,
          {
            id: `evt_${Date.now()}_${Math.random()}`,
            role: 'order_event',
            content: `Order ${data.order_id} is now ${data.status.replace(/_/g, ' ')}`,
            orderUpdate: data,
          },
        ]);
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [user?.id]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, statusText]);

  if (groupCodeRoute) {
    return (
      <GroupOrderView
        code={groupCodeRoute}
        onBack={() => {
          setGroupCodeRoute(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res =
        authMode === 'login'
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name: name || 'Twiggy User',
              city: 'Bengaluru',
              diet: 'veg',
              allergens: [],
              budget: 500,
            });
      localStorage.setItem('twiggy_token', res.token);
      setUser(res.user);
      refreshData();
    } catch (err) {
      setAuthError((err as Error).message);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('twiggy_token');
    setUser(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
  };

  const speak = (text: string) => {
    if (!voiceEnabled || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.replace(/[*#`]/g, ''));
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  };

  const toggleMic = () => {
    const SR = (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    if (!SR) {
      alert('Speech recognition is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    if (listening) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recognition = new (SR as any)();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setInput(transcript);
        sendMessage(transcript);
      }
    };
    recognition.start();
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setSending(true);
    setStatusText('Connecting to Genie...');

    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', content: text };
    const assistantId = `a_${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      tools: [],
    };

    const historyForApi = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    try {
      const token = localStorage.getItem('twiggy_token');
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: text, history: historyForApi }),
      });

      const reader = res.body?.getReader();
      if (!reader) throw new Error('Stream unavailable');
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = '';
      let finalReply = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const raw = line.slice(5).trim();
            if (!raw) continue;
            const payload = JSON.parse(raw);

            if (currentEvent === 'status') {
              setStatusText(String(payload));
            } else if (currentEvent === 'tool_call') {
              const tc = payload as ToolTrace;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId ? { ...m, tools: [...(m.tools || []), tc] } : m
                )
              );
            } else if (currentEvent === 'tool_result') {
              const tr = payload as ToolTrace;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m;
                  const tools = [...(m.tools || [])];
                  let idx = -1;
                  for (let i = tools.length - 1; i >= 0; i--) {
                    if (tools[i].name === tr.name && tools[i].result === undefined) {
                      idx = i;
                      break;
                    }
                  }
                  if (idx !== -1) tools[idx] = { ...tools[idx], result: tr.result, isError: tr.isError };
                  return { ...m, tools };
                })
              );
            } else if (currentEvent === 'token') {
              finalReply += String(payload);
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantId ? { ...m, content: finalReply } : m))
              );
            } else if (currentEvent === 'cart') {
              setCart(payload as CartView);
            } else if (currentEvent === 'done') {
              refreshData();
              speak(finalReply);
            } else if (currentEvent === 'error') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? { ...m, content: `⚠️ ${payload.message || 'Something went wrong'}` }
                    : m
                )
              );
            }
          }
        }
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, content: `⚠️ ${(err as Error).message}` } : m
        )
      );
    } finally {
      setSending(false);
      setStatusText('');
    }
  };

  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-amber-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-orange-100 p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-11 h-11 rounded-xl bg-orange-500 text-white flex items-center justify-center shadow-md">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Twiggy Genie</h1>
              <p className="text-xs text-slate-500">Order food with AI over MCP</p>
            </div>
          </div>

          <div className="flex gap-2 mb-5 bg-slate-100 p-1 rounded-xl">
            <button
              onClick={() => setAuthMode('login')}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                authMode === 'login' ? 'bg-white shadow text-slate-900' : 'text-slate-500'
              }`}
            >
              Sign In
            </button>
            <button
              onClick={() => setAuthMode('signup')}
              className={`flex-1 py-2 text-sm font-medium rounded-lg transition ${
                authMode === 'signup' ? 'bg-white shadow text-slate-900' : 'text-slate-500'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleAuth} className="space-y-3">
            {authMode === 'signup' && (
              <input
                type="text"
                placeholder="Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
              />
            )}
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            {authError && <p className="text-xs text-red-600">{authError}</p>}
            <button
              type="submit"
              className="w-full py-2.5 bg-orange-500 hover:bg-orange-600 text-white font-semibold rounded-xl transition cursor-pointer"
            >
              {authMode === 'login' ? 'Sign In & Start Ordering' : 'Create Account'}
            </button>
          </form>

          <p className="text-xs text-slate-400 text-center mt-4">
            Pre-filled with Demo Account (`demo@twiggy.in` / `twiggy123`)
          </p>
        </div>
      </div>
    );
  }

  const greeting = getMealGreeting();

  return (
    <div className="h-screen flex flex-col bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 px-4 md:px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-orange-500 text-white flex items-center justify-center">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-bold text-slate-900 leading-tight">Twiggy Genie</h1>
            <p className="text-xs text-slate-500">
              {user.city} • {user.diet.toUpperCase()}
              {user.allergens.length > 0 && ` • No ${user.allergens.join(', ')}`} • Budget ₹{user.budget}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setVoiceEnabled((v) => !v)}
            title="Toggle voice read-aloud"
            className={`p-2 rounded-lg border text-sm ${
              voiceEnabled ? 'bg-orange-50 border-orange-300 text-orange-600' : 'border-slate-200 text-slate-500'
            }`}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setShowProfile((p) => !p)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-sm hover:bg-slate-50"
          >
            <UserIcon className="w-4 h-4 text-slate-600" />
            <span className="hidden sm:inline">{user.name}</span>
          </button>
          <button
            onClick={handleLogout}
            title="Log out"
            className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-red-600"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Profile Drawer */}
      {showProfile && (
        <div className="bg-orange-50/70 border-b border-orange-200 px-6 py-4">
          <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">City</label>
              <select
                value={user.city}
                onChange={async (e) => {
                  const res = await api.updateProfile({ city: e.target.value });
                  setUser(res.user);
                }}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Diet</label>
              <select
                value={user.diet}
                onChange={async (e) => {
                  const res = await api.updateProfile({ diet: e.target.value as Diet });
                  setUser(res.user);
                }}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="veg">Veg</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Default Budget (₹)</label>
              <input
                type="number"
                value={user.budget}
                onChange={async (e) => {
                  const val = Number(e.target.value) || 500;
                  const res = await api.updateProfile({ budget: val });
                  setUser(res.user);
                }}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Allergens</label>
              <div className="flex flex-wrap gap-1">
                {ALLERGEN_OPTIONS.map((a) => {
                  const active = user.allergens.includes(a);
                  return (
                    <button
                      key={a}
                      onClick={async () => {
                        const next = active
                          ? user.allergens.filter((x) => x !== a)
                          : [...user.allergens, a];
                        const res = await api.updateProfile({ allergens: next });
                        setUser(res.user);
                      }}
                      className={`px-2 py-0.5 rounded-full text-xs border ${
                        active
                          ? 'bg-red-500 text-white border-red-500'
                          : 'bg-white text-slate-600 border-slate-300'
                      }`}
                    >
                      {a}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main 2-column body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Chat Column */}
        <main className="flex-1 flex flex-col min-w-0">
          <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-4">
            {messages.length === 0 && (
              <div className="max-w-xl mx-auto mt-8 text-center">
                <div className="w-14 h-14 rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mx-auto mb-3">
                  <Sparkles className="w-7 h-7" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  {greeting.slot}, {user.name.split(' ')[0]}!
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  I'm Genie. Tell me what you're craving (English or Hinglish), and I'll handle search,
                  allergens, diet rules, and checkout over MCP.
                </p>
                <div className="flex flex-wrap justify-center gap-2 mt-5">
                  {greeting.chips.map((chip) => (
                    <button
                      key={chip}
                      onClick={() => sendMessage(chip)}
                      className="px-3.5 py-2 bg-white border border-slate-200 hover:border-orange-400 rounded-xl text-xs text-slate-700 shadow-sm transition cursor-pointer"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => {
              if (m.role === 'order_event' && m.orderUpdate) {
                return (
                  <div
                    key={m.id}
                    className="max-w-2xl mx-auto bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center justify-between text-xs text-emerald-800"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      {m.content}
                    </span>
                    <span className="text-emerald-600">
                      {new Date(m.orderUpdate.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                );
              }

              const isUser = m.role === 'user';
              return (
                <div key={m.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-2xl rounded-2xl px-4 py-3 text-sm ${
                      isUser
                        ? 'bg-orange-500 text-white'
                        : 'bg-white border border-slate-200 text-slate-800 shadow-sm'
                    }`}
                  >
                    {!isUser && m.tools && m.tools.length > 0 && (
                      <div className="mb-2.5 border-b border-slate-100 pb-2">
                        <button
                          onClick={() =>
                            setExpandedTools((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                          }
                          className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800"
                        >
                          <Wrench className="w-3.5 h-3.5 text-orange-500" />
                          <span>{m.tools.length} MCP tool call(s)</span>
                          {expandedTools[m.id] ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {expandedTools[m.id] && (
                          <div className="mt-2 space-y-1.5">
                            {m.tools.map((t, idx) => (
                              <div
                                key={idx}
                                className={`text-xs rounded-lg p-2 font-mono ${
                                  t.isError ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-700'
                                }`}
                              >
                                <div className="font-semibold">
                                  {t.name}({JSON.stringify(t.args || {})})
                                </div>
                                {t.result !== undefined && (
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    → {JSON.stringify(t.result).slice(0, 180)}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap leading-relaxed">
                      {m.content || (!isUser && sending ? 'Thinking...' : '')}
                    </div>
                  </div>
                </div>
              );
            })}

            {statusText && (
              <div className="text-xs text-slate-400 italic px-2">{statusText}</div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input Bar */}
          <div className="p-4 bg-white border-t border-slate-200">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage();
              }}
              className="max-w-3xl mx-auto flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleMic}
                title="Voice input"
                className={`p-2.5 rounded-xl border transition ${
                  listening
                    ? 'bg-red-500 text-white border-red-500 animate-pulse'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Genie to order food, swap dishes, or track orders..."
                className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-orange-400"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="px-4 py-2.5 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white rounded-xl flex items-center gap-1.5 text-sm font-medium cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </div>
        </main>

        {/* Right Panel: Live Cart & Orders */}
        <aside className="hidden lg:flex w-96 bg-white border-l border-slate-200 flex-col">
          <div className="flex border-b border-slate-200">
            <button
              onClick={() => setActiveTab('cart')}
              className={`flex-1 py-3 text-sm font-medium flex items-center justify-center gap-2 border-b-2 ${
                activeTab === 'cart'
                  ? 'border-orange-500 text-orange-600'
                  : 'border-transparent text-slate-500'
              }`}
            >
              <ShoppingBag className="w-4 h-4" />
              Cart ({cart?.items.reduce((s, i) => s + i.quantity, 0) || 0})
            </button>
            <button
              onClick={() => setActiveTab('orders')}
              className={`flex-1 py-3 text-sm font-medium flex items-center justify-center gap-2 border-b-2 ${
                activeTab === 'orders'
                  ? 'border-orange-500 text-orange-600'
                  : 'border-transparent text-slate-500'
              }`}
            >
              <Clock className="w-4 h-4" />
              Orders ({orders.length})
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4">
            {activeTab === 'cart' ? (
              !cart || !cart.restaurant || cart.items.length === 0 ? (
                <div className="text-center text-slate-400 text-sm mt-16">
                  <ShoppingBag className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  Your cart is empty. Ask Genie to find something delicious!
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-bold text-slate-900">{cart.restaurant.name}</h3>
                      <p className="text-xs text-slate-500">
                        {cart.restaurant.cuisine} • ETA ~{cart.eta_minutes} mins
                      </p>
                    </div>
                    <button
                      onClick={async () => setCart((await api.clearCart()).cart)}
                      title="Clear cart"
                      className="text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {cart.requires_high_value_confirmation && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-800 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      Order exceeds ₹2,000 — explicit re-confirmation required.
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {cart.items.map((it) => (
                      <div
                        key={it.dish_id}
                        className="flex items-center justify-between bg-slate-50 p-2.5 rounded-xl"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="text-sm font-medium text-slate-800 truncate">{it.name}</div>
                          <div className="text-xs text-slate-500">₹{it.unit_price} each</div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={async () =>
                              setCart((await api.updateCartItem(it.dish_id, it.quantity - 1)).cart)
                            }
                            className="w-6 h-6 rounded-md bg-white border border-slate-200 flex items-center justify-center"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-semibold w-5 text-center">{it.quantity}</span>
                          <button
                            onClick={async () =>
                              setCart((await api.updateCartItem(it.dish_id, it.quantity + 1)).cart)
                            }
                            className="w-6 h-6 rounded-md bg-white border border-slate-200 flex items-center justify-center"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs text-slate-600">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>₹{cart.subtotal}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Delivery Fee</span>
                      <span>{cart.delivery_fee === 0 ? 'FREE' : `₹${cart.delivery_fee}`}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Taxes (5%)</span>
                      <span>₹{cart.taxes}</span>
                    </div>
                    <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-100">
                      <span>Total</span>
                      <span>₹{cart.total}</span>
                    </div>
                  </div>

                  {/* Group Order Bonus */}
                  <div className="pt-2 space-y-2">
                    <button
                      onClick={async () => {
                        const res = await api.createGroupOrder();
                        setShareCode(res.group.code);
                      }}
                      className="w-full py-2 border border-orange-300 text-orange-600 hover:bg-orange-50 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      <Users className="w-4 h-4" /> Start Group Order Link
                    </button>

                    {shareCode && (
                      <div className="bg-orange-50 border border-orange-200 rounded-xl p-2.5 text-xs space-y-2">
                        <div className="font-medium text-orange-900">
                          Share link: <code className="bg-white px-1 rounded">?group={shareCode}</code>
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => setGroupCodeRoute(shareCode)}
                            className="flex-1 py-1 bg-white border border-orange-300 rounded-lg text-orange-700"
                          >
                            Open Link
                          </button>
                          <button
                            onClick={async () => {
                              const synced = await api.syncGroupOrder(shareCode);
                              setCart(synced.cart);
                            }}
                            className="flex-1 py-1 bg-orange-500 text-white rounded-lg"
                          >
                            Sync Friends
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      onClick={() => sendMessage('Yes, please preview and confirm my order')}
                      className="w-full py-2.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-sm font-semibold"
                    >
                      Ask Genie to Checkout
                    </button>
                  </div>
                </div>
              )
            ) : orders.length === 0 ? (
              <div className="text-center text-slate-400 text-sm mt-16">No orders yet.</div>
            ) : (
              <div className="space-y-3">
                {orders.map((o) => {
                  const stepIdx = ORDER_STEPS.indexOf(o.status);
                  return (
                    <div key={o.id} className="border border-slate-200 rounded-xl p-3 space-y-2">
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="font-semibold text-sm text-slate-900">{o.restaurant_name}</div>
                          <div className="text-xs text-slate-500">{o.id} • ₹{o.total}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            o.status === 'DELIVERED'
                              ? 'bg-emerald-100 text-emerald-700'
                              : o.status === 'CANCELLED'
                              ? 'bg-red-100 text-red-700'
                              : 'bg-orange-100 text-orange-700'
                          }`}
                        >
                          {o.status}
                        </span>
                      </div>
                      {o.status !== 'CANCELLED' && (
                        <div className="flex gap-1">
                          {ORDER_STEPS.map((st, idx) => (
                            <div
                              key={st}
                              className={`h-1.5 flex-1 rounded-full ${
                                idx <= stepIdx ? 'bg-orange-500' : 'bg-slate-200'
                              }`}
                            />
                          ))}
                        </div>
                      )}
                      {(o.status === 'PLACED' || o.status === 'ACCEPTED' || o.status === 'PREPARING') && (
                        <button
                          onClick={async () => {
                            await api.cancelOrder(o.id);
                            refreshData();
                          }}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Cancel Order
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

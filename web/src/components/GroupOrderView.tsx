import { useEffect, useState } from 'react';
import { Users, Plus, ArrowLeft } from 'lucide-react';
import { api } from '../api';

export function GroupOrderView({ code, onBack }: { code: string; onBack: () => void }) {
  const [friendName, setFriendName] = useState('Friend');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getGroupOrder>> | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      const res = await api.getGroupOrder(code);
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [code]);

  const handleAdd = async (dishId: string) => {
    await api.addGroupItem(code, dishId, 1, friendName || 'Friend');
    await load();
  };

  if (loading) return <div className="p-8 text-center text-slate-500">Loading group order...</div>;
  if (error || !data) {
    return (
      <div className="p-8 max-w-lg mx-auto text-center">
        <p className="text-red-600 mb-4">{error || 'Group order not found'}</p>
        <button onClick={onBack} className="px-4 py-2 bg-orange-500 text-white rounded-lg">
          Back to Genie
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 p-4 md:p-8 max-w-4xl mx-auto">
      <button onClick={onBack} className="flex items-center gap-2 text-sm text-slate-600 hover:text-slate-900 mb-4">
        <ArrowLeft className="w-4 h-4" /> Back to Twiggy Genie
      </button>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-orange-600 font-semibold text-sm">
              <Users className="w-4 h-4" /> Group Order #{data.group.code}
            </div>
            <h1 className="text-2xl font-bold mt-1">{data.group.restaurant_name}</h1>
            <p className="text-sm text-slate-500">{data.group.city}</p>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Your Name</label>
            <input
              value={friendName}
              onChange={(e) => setFriendName(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm"
            />
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-slate-100">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Current Group Cart ({data.group.items.length} items)</h2>
          <div className="space-y-1.5">
            {data.group.items.map((it, idx) => (
              <div key={idx} className="flex justify-between text-sm bg-slate-50 px-3 py-1.5 rounded-lg">
                <span>
                  {it.quantity}× {it.name} <span className="text-xs text-slate-500">by {it.added_by}</span>
                </span>
                <span className="font-medium">₹{it.unit_price * it.quantity}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <h2 className="font-semibold text-slate-800 mb-3">Add Dishes from {data.group.restaurant_name}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {data.menu.map((d) => (
          <div key={d.id} className="bg-white p-4 rounded-xl border border-slate-200 flex items-center justify-between">
            <div>
              <div className="font-medium text-slate-900">{d.name}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                {d.veg_type.toUpperCase()} • Spice {d.spice_level}/5 • ₹{d.price}
              </div>
            </div>
            <button
              onClick={() => handleAdd(d.id)}
              className="flex items-center gap-1 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white text-sm rounded-lg"
            >
              <Plus className="w-4 h-4" /> Add
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

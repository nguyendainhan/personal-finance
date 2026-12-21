import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || `http://${window.location.hostname}:5000/api`;

const formatMoney = (amount, currency = 'TWD') => {
  if (currency === 'VND') return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);
  if (currency === 'USD') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(amount);
  return new Intl.NumberFormat('zh-TW', {
    style: 'currency',
    currency: 'TWD',
    maximumFractionDigits: 0
  }).format(amount);
};

// Nhúng và đọc metadata [M:CURRENCY|WALLET_NAME|NOTE] ngay trong tên khoản vay để đồng bộ 100% đa thiết bị
const DEBT_META_REGEX = /\s*\[M:([A-Z]{3})\|([^|\]]*)\|([^\]]*)\]$/;

const parseDebtName = (rawName) => {
  if (!rawName) return { title: '', currency: 'TWD', walletName: '', note: '' };
  const match = String(rawName).match(DEBT_META_REGEX);
  if (!match) {
    return { title: String(rawName), currency: 'TWD', walletName: '', note: '' };
  }
  return {
    title: String(rawName).replace(DEBT_META_REGEX, '').trim(),
    currency: match[1] || 'TWD',
    walletName: match[2] || '',
    note: match[3] || ''
  };
};

const encodeDebtName = (title, currency, walletName, note) => {
  const cleanTitle = (title || '').replace(DEBT_META_REGEX, '').trim();
  const safeWallet = (walletName || '').replace(/[|\]]/g, '').trim();
  const safeNote = (note || '').replace(/[|\]]/g, '').trim();
  const curr = currency || 'TWD';
  return `${cleanTitle} [M:${curr}|${safeWallet}|${safeNote}]`.slice(0, 250);
};

const Debts = () => {
  const [debts, setDebts] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [onlineRates, setOnlineRates] = useState({ TWD: 1, VND: 780, USD: 0.031 });
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  // Bộ lọc
  const [filterType, setFilterType] = useState('ALL'); // 'ALL' | 'LEND' | 'BORROW'
  const [filterStatus, setFilterStatus] = useState('ONGOING'); // 'ONGOING' | 'COMPLETED' | 'ALL'
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state
  const [modalMode, setModalMode] = useState(null); // null | 'add' | 'repay' | 'edit'
  const [selectedDebt, setSelectedDebt] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Form thêm mới
  const [addForm, setAddForm] = useState({
    type: 'LEND',
    title: '',
    total_amount: '',
    due_date: '',
    note: '',
    sync_wallet: true,
    wallet_id: '',
    currency: 'TWD'
  });

  // Form ghi nhận thu nợ / trả nợ
  const [repayForm, setRepayForm] = useState({
    amount: '',
    sync_wallet: true,
    wallet_id: ''
  });

  // Form sửa tiến độ thủ công
  const [editForm, setEditForm] = useState({
    paid_amount: '',
    status: 'ONGOING'
  });

  const customVndRate = Number(localStorage.getItem('custom_twd_vnd_rate'));
  const rates = useMemo(() => ({
    ...onlineRates,
    VND: customVndRate > 0 ? customVndRate : (onlineRates.VND || 780)
  }), [onlineRates, customVndRate]);

  useEffect(() => {
    const fetchAll = async () => {
      setLoading(true);
      try {
        const [debtsRes, walletsRes, ratesRes] = await Promise.all([
          axios.get(`${API_BASE}/plans/debts`),
          axios.get(`${API_BASE}/wallets`),
          fetch('https://api.exchangerate-api.com/v4/latest/TWD').then(r => r.json()).catch(() => ({}))
        ]);

        if (debtsRes.data.success) setDebts(debtsRes.data.data);
        if (walletsRes.data.success) {
          setWallets(walletsRes.data.data);
        }
        if (ratesRes?.rates) {
          setOnlineRates(ratesRes.rates);
        }
      } catch (error) {
        console.error('Lỗi tải dữ liệu Vay & Cho mượn:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchAll();
  }, [refresh]);

  // Chuẩn hóa danh sách nợ kèm metadata đã giải mã
  const parsedDebts = useMemo(() => {
    return debts.map((d) => {
      const meta = parseDebtName(d.name);
      const total = Number(d.total_amount || 0);
      const paid = Number(d.paid_amount || 0);
      const remaining = Math.max(0, total - paid);
      const isOverdue =
        d.status !== 'COMPLETED' &&
        d.due_date &&
        new Date(d.due_date) < new Date(new Date().toDateString());
      return {
        ...d,
        ...meta,
        total,
        paid,
        remaining,
        isOverdue
      };
    });
  }, [debts]);

  // Tổng hợp cho mượn / đi vay (còn lại chưa hoàn tất)
  const summary = useMemo(() => {
    let totalLendTwd = 0;
    let totalBorrowTwd = 0;
    const lendByCurrency = {};
    const borrowByCurrency = {};
    let ongoingLendCount = 0;
    let ongoingBorrowCount = 0;

    parsedDebts.forEach((item) => {
      if (item.status === 'COMPLETED' || item.remaining <= 0) return;
      const curr = item.currency || 'TWD';
      const inTwd = rates[curr] ? (item.remaining / rates[curr]) * rates.TWD : item.remaining;

      if (item.type === 'LEND') {
        totalLendTwd += inTwd;
        lendByCurrency[curr] = (lendByCurrency[curr] || 0) + item.remaining;
        ongoingLendCount += 1;
      } else {
        totalBorrowTwd += inTwd;
        borrowByCurrency[curr] = (borrowByCurrency[curr] || 0) + item.remaining;
        ongoingBorrowCount += 1;
      }
    });

    return {
      totalLendTwd,
      totalBorrowTwd,
      lendByCurrency,
      borrowByCurrency,
      ongoingLendCount,
      ongoingBorrowCount
    };
  }, [parsedDebts, rates]);

  // Danh sách sau khi lọc
  const filteredDebts = useMemo(() => {
    return parsedDebts.filter((item) => {
      if (filterType !== 'ALL' && item.type !== filterType) return false;
      if (filterStatus !== 'ALL' && item.status !== filterStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchTitle = item.title.toLowerCase().includes(q);
        const matchNote = item.note.toLowerCase().includes(q);
        const matchWallet = item.walletName.toLowerCase().includes(q);
        if (!matchTitle && !matchNote && !matchWallet) return false;
      }
      return true;
    });
  }, [parsedDebts, filterType, filterStatus, searchQuery]);

  // Mở modal thêm mới
  const openAddModal = (defaultType = 'LEND') => {
    const defaultWallet = wallets[0] || null;
    setAddForm({
      type: defaultType,
      title: '',
      total_amount: '',
      due_date: '',
      note: '',
      sync_wallet: wallets.length > 0,
      wallet_id: defaultWallet ? String(defaultWallet.id) : '',
      currency: defaultWallet?.currency || 'TWD'
    });
    setModalMode('add');
  };

  // Mở modal ghi nhận thu nợ / trả nợ
  const openRepayModal = (debtItem) => {
    setSelectedDebt(debtItem);
    // Ưu tiên chọn ví có cùng tên hoặc cùng loại tiền tệ với khoản vay/mượn
    const matchedWallet =
      wallets.find(w => w.name === debtItem.walletName && w.currency === debtItem.currency) ||
      wallets.find(w => w.currency === debtItem.currency) ||
      wallets[0] ||
      null;

    setRepayForm({
      amount: String(debtItem.remaining),
      sync_wallet: Boolean(matchedWallet),
      wallet_id: matchedWallet ? String(matchedWallet.id) : ''
    });
    setModalMode('repay');
  };

  // Mở modal sửa thủ công
  const openEditModal = (debtItem) => {
    setSelectedDebt(debtItem);
    setEditForm({
      paid_amount: String(debtItem.paid),
      status: debtItem.status
    });
    setModalMode('edit');
  };

  // Xử lý lưu khoản mới
  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const amountNum = Number(addForm.total_amount);
      const selectedWallet = wallets.find(w => String(w.id) === String(addForm.wallet_id));
      const finalCurrency = addForm.sync_wallet && selectedWallet ? selectedWallet.currency : addForm.currency;
      const encodedName = encodeDebtName(
        addForm.title,
        finalCurrency,
        addForm.sync_wallet && selectedWallet ? selectedWallet.name : '',
        addForm.note
      );

      await axios.post(`${API_BASE}/plans/debts`, {
        name: encodedName,
        type: addForm.type,
        total_amount: amountNum,
        due_date: addForm.due_date || null
      });

      // Tự động cập nhật số dư ví (KHÔNG tạo giao dịch chi tiêu / thu nhập)
      if (addForm.sync_wallet && selectedWallet) {
        const currentBal = Number(selectedWallet.balance);
        const nextBal = addForm.type === 'LEND'
          ? currentBal - amountNum
          : currentBal + amountNum;

        await axios.put(`${API_BASE}/wallets/${selectedWallet.id}`, {
          name: selectedWallet.name,
          balance: nextBal,
          currency: selectedWallet.currency
        });
      }

      setModalMode(null);
      setRefresh(prev => prev + 1);
    } catch (error) {
      alert('Lỗi khi lưu: ' + (error.response?.data?.message || error.message));
    } finally {
      setSubmitting(false);
    }
  };

  // Xử lý ghi nhận thu nợ / trả nợ
  const handleRepaySubmit = async (e) => {
    e.preventDefault();
    if (submitting || !selectedDebt) return;
    setSubmitting(true);
    try {
      const repayNum = Number(repayForm.amount);
      if (!repayNum || repayNum <= 0) {
        alert('Vui lòng nhập số tiền hợp lệ!');
        setSubmitting(false);
        return;
      }

      const newPaid = selectedDebt.paid + repayNum;
      const newStatus = newPaid >= selectedDebt.total ? 'COMPLETED' : 'ONGOING';

      await axios.put(`${API_BASE}/plans/debts/${selectedDebt.id}`, {
        paid_amount: newPaid,
        status: newStatus
      });

      // Cập nhật số dư ví tương ứng (KHÔNG tạo giao dịch thu nhập / chi tiêu)
      if (repayForm.sync_wallet && repayForm.wallet_id) {
        const targetWallet = wallets.find(w => String(w.id) === String(repayForm.wallet_id));
        if (targetWallet) {
          const currentBal = Number(targetWallet.balance);
          const nextBal = selectedDebt.type === 'LEND'
            ? currentBal + repayNum // Người ta trả mình -> cộng vào ví
            : currentBal - repayNum; // Mình trả nợ -> trừ ở ví

          await axios.put(`${API_BASE}/wallets/${targetWallet.id}`, {
            name: targetWallet.name,
            balance: nextBal,
            currency: targetWallet.currency
          });
        }
      }

      setModalMode(null);
      setSelectedDebt(null);
      setRefresh(prev => prev + 1);
    } catch (error) {
      alert('Lỗi khi cập nhật: ' + (error.response?.data?.message || error.message));
    } finally {
      setSubmitting(false);
    }
  };

  // Xử lý sửa tiến độ thủ công (không đụng số dư ví)
  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (submitting || !selectedDebt) return;
    setSubmitting(true);
    try {
      await axios.put(`${API_BASE}/plans/debts/${selectedDebt.id}`, {
        paid_amount: Number(editForm.paid_amount),
        status: editForm.status
      });
      setModalMode(null);
      setSelectedDebt(null);
      setRefresh(prev => prev + 1);
    } catch (error) {
      alert('Lỗi: ' + (error.response?.data?.message || error.message));
    } finally {
      setSubmitting(false);
    }
  };

  // Xóa khoản nợ
  const handleDelete = async (debtItem) => {
    if (!window.confirm(`Bạn có chắc muốn xóa khoản "${debtItem.title}" khỏi sổ? (Số dư ví hiện tại sẽ giữ nguyên)`)) {
      return;
    }
    try {
      await axios.delete(`${API_BASE}/plans/debts/${debtItem.id}`);
      setRefresh(prev => prev + 1);
    } catch (error) {
      if (error.response?.status === 404) {
        alert('Máy chủ Backend chưa kích hoạt API xóa khoản nợ. Bạn có thể bấm Sửa ✏️ để chuyển sang trạng thái "Đã hoàn thành".');
      } else {
        alert('Lỗi khi xóa: ' + (error.response?.data?.message || error.message));
      }
    }
  };

  const calculateProgress = (current, total) => {
    if (!total || total === 0) return 0;
    return Math.min((Number(current) / Number(total)) * 100, 100).toFixed(1);
  };

  const selectedAddWallet = wallets.find(w => String(w.id) === String(addForm.wallet_id));
  const selectedRepayWallet = wallets.find(w => String(w.id) === String(repayForm.wallet_id));
  const repayCurrencyMismatch =
    selectedDebt &&
    repayForm.sync_wallet &&
    selectedRepayWallet &&
    selectedRepayWallet.currency !== selectedDebt.currency;

  return (
    <div>
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-5 sm:mb-6 gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-800">Sổ Vay & Cho mượn</h2>
          <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
            Tự động cập nhật số dư ví nhưng <strong>không tính vào Chi tiêu / Thu nhập tháng</strong>
          </p>
        </div>

        <div className="flex gap-2 w-full sm:w-auto">
          <button
            onClick={() => openAddModal('LEND')}
            className="flex-1 sm:flex-none bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2.5 sm:py-2 rounded-lg text-sm sm:text-base font-semibold transition shadow-xs whitespace-nowrap"
          >
            📤 + Cho mượn
          </button>
          <button
            onClick={() => openAddModal('BORROW')}
            className="flex-1 sm:flex-none bg-red-600 hover:bg-red-700 text-white px-3.5 py-2.5 sm:py-2 rounded-lg text-sm sm:text-base font-semibold transition shadow-xs whitespace-nowrap"
          >
            📥 + Đi vay
          </button>
        </div>
      </div>

      {/* 2 THẺ TỔNG QUAN */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 mb-5 sm:mb-6">
        {/* Đang cho mượn */}
        <div className="bg-gradient-to-br from-amber-500 to-orange-500 rounded-2xl p-5 text-white shadow-md">
          <div className="flex items-center justify-between mb-1">
            <p className="text-amber-100 text-xs sm:text-sm font-medium">📤 Người khác đang nợ bạn (Cần thu về)</p>
            <span className="bg-white/20 text-xs px-2 py-0.5 rounded-full font-semibold">
              {summary.ongoingLendCount} khoản
            </span>
          </div>
          <h3 className="text-2xl sm:text-4xl font-bold tracking-tight">
            {formatMoney(summary.totalLendTwd, 'TWD')}
          </h3>
          {Object.keys(summary.lendByCurrency).length > 0 && (
            <div className="flex flex-wrap gap-4 mt-3 pt-3 border-t border-white/20 text-xs sm:text-sm">
              {Object.entries(summary.lendByCurrency).map(([curr, amt]) => (
                <span key={curr} className="bg-white/15 px-2.5 py-1 rounded-lg">
                  {curr}: <strong>{formatMoney(amt, curr)}</strong>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Đang đi vay */}
        <div className="bg-gradient-to-br from-rose-500 to-red-600 rounded-2xl p-5 text-white shadow-md">
          <div className="flex items-center justify-between mb-1">
            <p className="text-rose-100 text-xs sm:text-sm font-medium">📥 Bạn đang đi vay (Cần trả)</p>
            <span className="bg-white/20 text-xs px-2 py-0.5 rounded-full font-semibold">
              {summary.ongoingBorrowCount} khoản
            </span>
          </div>
          <h3 className="text-2xl sm:text-4xl font-bold tracking-tight">
            {formatMoney(summary.totalBorrowTwd, 'TWD')}
          </h3>
          {Object.keys(summary.borrowByCurrency).length > 0 && (
            <div className="flex flex-wrap gap-4 mt-3 pt-3 border-t border-white/20 text-xs sm:text-sm">
              {Object.entries(summary.borrowByCurrency).map(([curr, amt]) => (
                <span key={curr} className="bg-white/15 px-2.5 py-1 rounded-lg">
                  {curr}: <strong>{formatMoney(amt, curr)}</strong>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* BỘ LỌC */}
      <div className="bg-white p-3.5 sm:p-4 rounded-xl shadow-xs border border-gray-100 mb-5 flex flex-col sm:flex-row gap-2.5 sm:gap-3">
        <div className="relative flex-1">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">🔍</span>
          <input
            type="text"
            placeholder="Tìm tên người, ghi chú, ví..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-blue-500"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <select
          className="px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none bg-white focus:border-blue-500 cursor-pointer"
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
        >
          <option value="ALL">🤝 Tất cả (Vay & Cho mượn)</option>
          <option value="LEND">📤 Chỉ xem Cho mượn</option>
          <option value="BORROW">📥 Chỉ xem Đi vay</option>
        </select>

        <select
          className="px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none bg-white focus:border-blue-500 cursor-pointer"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
        >
          <option value="ONGOING">⏳ Đang theo dõi (Chưa xong)</option>
          <option value="COMPLETED">✅ Đã hoàn tất</option>
          <option value="ALL">📋 Tất cả trạng thái</option>
        </select>
      </div>

      {/* DANH SÁCH THẺ VAY & CHO MƯỢN */}
      {loading ? (
        <div className="text-center p-10 text-gray-500">Đang tải dữ liệu...</div>
      ) : filteredDebts.length === 0 ? (
        <div className="bg-white rounded-xl shadow-xs border border-gray-100 p-8 text-center text-gray-500">
          <p className="text-3xl mb-2">🤝</p>
          <p className="text-sm sm:text-base">
            {filterStatus === 'ONGOING'
              ? 'Hiện không có khoản vay / cho mượn nào đang mở.'
              : 'Không tìm thấy khoản vay / cho mượn nào khớp bộ lọc.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {filteredDebts.map((item) => {
            const percent = calculateProgress(item.paid, item.total);
            const isLend = item.type === 'LEND';
            const isDone = item.status === 'COMPLETED';

            return (
              <div
                key={item.id}
                className={`bg-white p-5 rounded-2xl shadow-xs border transition flex flex-col justify-between ${
                  isDone ? 'border-green-200 bg-green-50/20' : item.isOverdue ? 'border-red-300' : 'border-gray-100'
                }`}
              >
                <div>
                  <div className="flex justify-between items-start gap-2 mb-2">
                    <h3 className="font-bold text-lg text-gray-800 leading-snug">{item.title}</h3>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                          isDone
                            ? 'bg-green-100 text-green-700'
                            : isLend
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {isDone ? 'Đã xong' : isLend ? 'Cho mượn' : 'Đi vay'}
                      </span>
                      <button
                        onClick={() => openEditModal(item)}
                        className="p-1 text-gray-400 hover:text-blue-600 transition"
                        title="Chỉnh sửa tiến độ"
                      >
                        ✏️
                      </button>
                      <button
                        onClick={() => handleDelete(item)}
                        className="p-1 text-gray-400 hover:text-red-600 transition"
                        title="Xóa khoản này"
                      >
                        🗑️
                      </button>
                    </div>
                  </div>

                  {/* Thông tin phụ: ví, hạn trả, ghi chú */}
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 mb-3">
                    {item.walletName && <span>🏦 Ví: {item.walletName}</span>}
                    {item.due_date && (
                      <span className={item.isOverdue ? 'text-red-600 font-semibold' : ''}>
                        📅 Hạn: {new Date(item.due_date).toLocaleDateString('zh-TW')}
                        {item.isOverdue ? ' (Quá hạn)' : ''}
                      </span>
                    )}
                  </div>
                  {item.note && (
                    <p className="text-xs text-gray-500 bg-gray-50 px-2.5 py-1.5 rounded-lg mb-3 break-words">
                      📝 {item.note}
                    </p>
                  )}

                  {/* Chi tiết số tiền */}
                  <div className="grid grid-cols-2 gap-2 bg-gray-50/80 p-3 rounded-xl mb-3 text-sm">
                    <div>
                      <p className="text-xs text-gray-500">Tổng số tiền</p>
                      <p className="font-bold text-gray-800">{formatMoney(item.total, item.currency)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-gray-500">Còn lại</p>
                      <p className={`font-bold ${isDone ? 'text-green-600' : isLend ? 'text-amber-600' : 'text-red-600'}`}>
                        {formatMoney(item.remaining, item.currency)}
                      </p>
                    </div>
                  </div>

                  {/* Tiến độ */}
                  <div className="mb-1 flex justify-between text-xs font-medium">
                    <span className="text-gray-600">
                      {isLend ? 'Đã thu về:' : 'Đã trả:'} {formatMoney(item.paid, item.currency)}
                    </span>
                    <span className={isDone ? 'text-green-600 font-bold' : 'text-gray-700'}>{percent}%</span>
                  </div>
                  <div className="w-full bg-gray-200 rounded-full h-2 mb-4 overflow-hidden">
                    <div
                      className={`h-2 rounded-full transition-all duration-300 ${
                        isDone ? 'bg-green-500' : isLend ? 'bg-amber-500' : 'bg-red-500'
                      }`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>

                {/* Nút hành động chính */}
                {!isDone ? (
                  <button
                    onClick={() => openRepayModal(item)}
                    className={`w-full py-2.5 rounded-xl text-sm font-semibold text-white transition shadow-xs ${
                      isLend ? 'bg-green-600 hover:bg-green-700' : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isLend ? '💵 Ghi nhận họ trả nợ' : '💸 Ghi nhận mình trả nợ'}
                  </button>
                ) : (
                  <div className="text-center text-xs font-semibold text-green-700 bg-green-100/70 py-2 rounded-xl">
                    ✅ Đã thanh toán hoàn tất
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* === MODAL 1: THÊM KHOẢN CHO MƯỢN / ĐI VAY === */}
      {modalMode === 'add' && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-md shadow-2xl my-auto">
            <h3 className="text-xl font-bold text-gray-800 mb-4">
              {addForm.type === 'LEND' ? '📤 Thêm khoản Cho mượn' : '📥 Thêm khoản Đi vay'}
            </h3>

            {/* Chuyển đổi nhanh giữa Cho mượn & Đi vay */}
            <div className="grid grid-cols-2 bg-gray-100 p-1 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setAddForm(prev => ({ ...prev, type: 'LEND' }))}
                className={`py-2 rounded-lg text-sm font-semibold transition ${
                  addForm.type === 'LEND' ? 'bg-white text-amber-600 shadow-xs' : 'text-gray-600'
                }`}
              >
                📤 Cho người ta mượn
              </button>
              <button
                type="button"
                onClick={() => setAddForm(prev => ({ ...prev, type: 'BORROW' }))}
                className={`py-2 rounded-lg text-sm font-semibold transition ${
                  addForm.type === 'BORROW' ? 'bg-white text-red-600 shadow-xs' : 'text-gray-600'
                }`}
              >
                📥 Mình đi vay
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-3.5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {addForm.type === 'LEND' ? 'Tên người mượn / Nội dung' : 'Tên người cho vay / Nội dung'}
                </label>
                <input
                  type="text"
                  required
                  placeholder={addForm.type === 'LEND' ? 'VD: Cho anh A mượn' : 'VD: Vay bạn B'}
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none focus:border-blue-500"
                  value={addForm.title}
                  onChange={(e) => setAddForm({ ...addForm, title: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Số tiền ({addForm.sync_wallet && selectedAddWallet ? selectedAddWallet.currency : addForm.currency})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  min="1"
                  placeholder="Nhập số tiền..."
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none focus:border-blue-500 font-semibold"
                  value={addForm.total_amount}
                  onChange={(e) => setAddForm({ ...addForm, total_amount: e.target.value })}
                />
              </div>

              {/* Liên kết ví */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 w-4 h-4 accent-blue-600"
                    checked={addForm.sync_wallet}
                    onChange={(e) => setAddForm({ ...addForm, sync_wallet: e.target.checked })}
                  />
                  <div className="text-xs sm:text-sm">
                    <span className="font-semibold text-blue-900">
                      {addForm.type === 'LEND' ? 'Tự động trừ tiền khỏi Ví' : 'Tự động cộng tiền vào Ví'}
                    </span>
                    <p className="text-xs text-blue-700">
                      Chỉ thay đổi số dư Ví, <strong>không tính vào Chi tiêu / Thu nhập tháng</strong>.
                    </p>
                  </div>
                </label>

                {addForm.sync_wallet ? (
                  <select
                    required
                    className="w-full border border-blue-300 bg-white rounded-lg p-2.5 text-sm outline-none"
                    value={addForm.wallet_id}
                    onChange={(e) => {
                      const w = wallets.find(item => String(item.id) === e.target.value);
                      setAddForm({ ...addForm, wallet_id: e.target.value, currency: w?.currency || 'TWD' });
                    }}
                  >
                    {wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} (Dư: {formatMoney(w.balance, w.currency)})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div>
                    <label className="block text-xs text-blue-800 mb-1">Loại tiền tệ của khoản này</label>
                    <select
                      className="w-full border border-blue-300 bg-white rounded-lg p-2 text-sm outline-none"
                      value={addForm.currency}
                      onChange={(e) => setAddForm({ ...addForm, currency: e.target.value })}
                    >
                      <option value="TWD">Đài tệ (TWD)</option>
                      <option value="VND">Việt Nam Đồng (VND)</option>
                      <option value="USD">Đô la Mỹ (USD)</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Hạn trả (không bắt buộc)</label>
                  <input
                    type="date"
                    className="w-full border border-gray-300 rounded-lg p-2.5 outline-none text-sm"
                    value={addForm.due_date}
                    onChange={(e) => setAddForm({ ...addForm, due_date: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Ghi chú</label>
                  <input
                    type="text"
                    placeholder="VD: Chuyển khoản..."
                    className="w-full border border-gray-300 rounded-lg p-2.5 outline-none text-sm"
                    value={addForm.note}
                    onChange={(e) => setAddForm({ ...addForm, note: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="flex-1 px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`flex-1 px-4 py-2.5 text-white rounded-lg font-semibold ${
                    addForm.type === 'LEND' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {submitting ? 'Đang lưu...' : 'Lưu khoản này'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* === MODAL 2: GHI NHẬN THU NỢ / TRẢ NỢ === */}
      {modalMode === 'repay' && selectedDebt && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-md shadow-2xl my-auto">
            <h3 className="text-xl font-bold text-gray-800 mb-1">
              {selectedDebt.type === 'LEND' ? '💵 Ghi nhận họ trả nợ' : '💸 Ghi nhận mình trả nợ'}
            </h3>
            <p className="text-sm text-gray-500 mb-4">
              {selectedDebt.title} • Còn lại:{' '}
              <strong className="text-gray-800">{formatMoney(selectedDebt.remaining, selectedDebt.currency)}</strong>
            </p>

            <form onSubmit={handleRepaySubmit} className="space-y-4">
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-sm font-medium text-gray-700">
                    Số tiền trả lần này ({selectedDebt.currency})
                  </label>
                  <button
                    type="button"
                    onClick={() => setRepayForm(prev => ({ ...prev, amount: String(selectedDebt.remaining) }))}
                    className="text-xs text-blue-600 font-semibold hover:underline"
                  >
                    Điền toàn bộ ({formatMoney(selectedDebt.remaining, selectedDebt.currency)})
                  </button>
                </div>
                <input
                  type="number"
                  step="any"
                  required
                  min="1"
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none focus:border-blue-500 font-bold text-lg"
                  value={repayForm.amount}
                  onChange={(e) => setRepayForm({ ...repayForm, amount: e.target.value })}
                />
              </div>

              <div className="bg-green-50/70 border border-green-200 rounded-xl p-3.5 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 w-4 h-4 accent-green-600"
                    checked={repayForm.sync_wallet}
                    onChange={(e) => setRepayForm({ ...repayForm, sync_wallet: e.target.checked })}
                  />
                  <div className="text-xs sm:text-sm">
                    <span className="font-semibold text-green-900">
                      {selectedDebt.type === 'LEND' ? 'Tự động cộng tiền vào Ví nhận' : 'Tự động trừ tiền ở Ví trả'}
                    </span>
                    <p className="text-xs text-green-700">
                      Số dư ví sẽ cập nhật ngay và <strong>không làm lệch Thu / Chi tháng</strong>.
                    </p>
                  </div>
                </label>

                {repayForm.sync_wallet && (
                  <>
                    <select
                      required
                      className="w-full border border-green-300 bg-white rounded-lg p-2.5 text-sm outline-none"
                      value={repayForm.wallet_id}
                      onChange={(e) => setRepayForm({ ...repayForm, wallet_id: e.target.value })}
                    >
                      {wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.currency} - Dư: {formatMoney(w.balance, w.currency)})
                        </option>
                      ))}
                    </select>
                    {repayCurrencyMismatch && (
                      <p className="text-xs text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200">
                        ⚠️ Lưu ý: Ví đang chọn dùng tiền <strong>{selectedRepayWallet.currency}</strong>, khác với khoản nợ (<strong>{selectedDebt.currency}</strong>). Hãy chọn ví cùng loại tiền tệ nhé!
                      </p>
                    )}
                  </>
                )}
              </div>

              <div className="flex gap-3 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="flex-1 px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg font-medium"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 px-4 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded-lg font-semibold"
                >
                  {submitting ? 'Đang cập nhật...' : 'Xác nhận'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* === MODAL 3: CHỈNH SỬA TIẾN ĐỘ THỦ CÔNG === */}
      {modalMode === 'edit' && selectedDebt && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-bold text-gray-800 mb-1">Chỉnh sửa tiến độ</h3>
            <p className="text-xs text-gray-500 mb-4">
              {selectedDebt.title} (Chỉnh sửa ở đây chỉ đổi con số ghi sổ, không thay đổi số dư Ví)
            </p>
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-gray-600 mb-1">
                  Tổng đã thu / đã trả ({selectedDebt.currency})
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  min="0"
                  className="w-full border p-2.5 rounded-lg outline-none"
                  value={editForm.paid_amount}
                  onChange={(e) => setEditForm({ ...editForm, paid_amount: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm text-gray-600 mb-1">Trạng thái</label>
                <select
                  className="w-full border p-2.5 rounded-lg outline-none bg-white"
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                >
                  <option value="ONGOING">Đang theo dõi</option>
                  <option value="COMPLETED">Đã hoàn tất</option>
                </select>
              </div>
              <div className="flex gap-3 pt-3 border-t">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="flex-1 px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 px-4 py-2.5 bg-gray-800 text-white rounded-lg font-medium"
                >
                  Lưu lại
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Debts;

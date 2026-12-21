import { useState, useEffect, useRef, useMemo } from 'react';
import axios from 'axios';
import * as XLSX from 'xlsx';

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

const renderIcon = (icon) => {
  if (!icon || String(icon).startsWith('fa-')) return '🏷️';
  return icon;
};

// Lưu và đọc thông tin quy đổi ngoại tệ [⇄toAmount|rate] ngay trong trường note để đồng bộ 100% giữa mọi thiết bị
const META_REGEX = /\s*\[⇄([0-9.]+)(?:\|([0-9.]+))?\]$/;

const parseNoteMeta = (rawNote) => {
  if (!rawNote) return { cleanNote: '', metaToAmount: null, metaRate: null };
  const match = String(rawNote).match(META_REGEX);
  if (!match) return { cleanNote: rawNote, metaToAmount: null, metaRate: null };
  return {
    cleanNote: String(rawNote).replace(META_REGEX, '').trim(),
    metaToAmount: match[1] ? Number(match[1]) : null,
    metaRate: match[2] ? Number(match[2]) : null
  };
};

const buildNoteWithMeta = (cleanNote, toAmount, rate) => {
  const base = (cleanNote || '').replace(META_REGEX, '').trim();
  if (!toAmount || Number(toAmount) <= 0) return base;
  const ratePart = rate && Number(rate) > 0 ? `|${Number(Number(rate).toFixed(4))}` : '';
  return `${base} [⇄${Number(toAmount)}${ratePart}]`.trim();
};

const Transactions = () => {
  const [transactions, setTransactions] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [categories, setCategories] = useState([]);
  const [rates, setRates] = useState({ TWD: 1, VND: 780, USD: 0.031 });
  const [loading, setLoading] = useState(true);
  const [refreshTrigger, setRefreshTrigger] = useState(0); 

  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());

  // === BỘ LỌC TÌM KIẾM NHANH ===
  const [searchQuery, setSearchQuery] = useState('');
  const [filterWallet, setFilterWallet] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [filterCategory, setFilterCategory] = useState('ALL');

  // === TÍNH NĂNG TÍCH CHỌN NHẬP SAI & XÓA HOÀN TIỀN ĐẢM BẢO ===
  const [selectedWrongIds, setSelectedWrongIds] = useState([]);
  const [deleteTargetTx, setDeleteTargetTx] = useState(null); // Modal xác nhận xóa từng mục
  const [deleteRefundChecked, setDeleteRefundChecked] = useState(true); // Mặc định tích "Nhập sai -> Hoàn lại tiền về ví"
  const [deleting, setDeleting] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [manualRateOrAmount, setManualRateOrAmount] = useState(false);
  const [formData, setFormData] = useState({
    amount: '',
    exchange_rate: '',
    to_amount: '',
    type: 'EXPENSE',
    wallet_id: '',
    to_wallet_id: '',
    category_id: '',
    transaction_date: new Date().toISOString().split('T')[0],
    note: ''
  });

  // Tham chiếu đến thẻ input file ẩn
  const fileInputRef = useRef(null);

  // Tính tỷ giá 1 đơn vị fromCurr = ? đơn vị toCurr từ bảng rates
  const getOnlineUnitRate = (fromCurr, toCurr, currentRates = rates) => {
    if (!fromCurr || !toCurr || fromCurr === toCurr) return 1;
    if (currentRates[fromCurr] && currentRates[toCurr]) {
      const rawRate = (1 / currentRates[fromCurr]) * currentRates[toCurr];
      return toCurr === 'USD' ? Number(rawRate.toFixed(4)) : Number(rawRate.toFixed(2));
    }
    return 1;
  };

  // Hàm tính quy đổi theo tỷ giá
  const computeConvertedByRate = (rawAmount, unitRate, toCurr) => {
    const num = Number(rawAmount);
    const r = Number(unitRate);
    if (!num || isNaN(num) || !r || isNaN(r)) return '';
    const converted = num * r;
    return toCurr === 'USD' ? String(Number(converted.toFixed(2))) : String(Math.round(converted));
  };

  const computeConvertedWithRates = (rawAmount, fromCurr, toCurr, currentRates = rates) => {
    const unitRate = getOnlineUnitRate(fromCurr, toCurr, currentRates);
    return computeConvertedByRate(rawAmount, unitRate, toCurr);
  };

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const [txRes, walletsRes, catRes, ratesRes] = await Promise.all([
          axios.get(`${API_BASE}/transactions?month=${selectedMonth}&year=${selectedYear}`),
          axios.get(`${API_BASE}/wallets`),
          axios.get(`${API_BASE}/categories`),
          fetch('https://api.exchangerate-api.com/v4/latest/TWD').then(res => res.json()).catch(() => ({}))
        ]);

        const activeRates = ratesRes?.rates || rates;
        if (ratesRes?.rates) {
          setRates(ratesRes.rates);
        }

        const fetchedTxs = txRes.data.success ? txRes.data.data : [];
        let fetchedWallets = walletsRes.data.success ? walletsRes.data.data : [];

        // Tự động đồng bộ số dư ví nhận nếu giao dịch chuyển khoản khác tiền tệ trước đó chỉ mới cộng số tiền gốc (VD: 20,000 TWD -> 20,000 VND)
        for (const tx of fetchedTxs) {
          if (tx.type === 'TRANSFER' && tx.to_wallet_id) {
            const fromW = fetchedWallets.find(w => String(w.id) === String(tx.wallet_id));
            const toW = fetchedWallets.find(w => String(w.id) === String(tx.to_wallet_id));
            if (fromW && toW && fromW.currency !== toW.currency) {
              const rawAmt = Number(tx.amount);
              const curBal = Number(toW.balance);
              const { metaToAmount } = parseNoteMeta(tx.note);
              const savedCustom = metaToAmount || Number(localStorage.getItem(`tx_to_amount_${tx.id}`));
              const expectedAmount = savedCustom > 0
                ? savedCustom
                : Number(computeConvertedWithRates(rawAmt, fromW.currency, toW.currency, activeRates));

              if (rawAmt > 0 && curBal === rawAmt && expectedAmount > 0 && expectedAmount !== rawAmt) {
                await axios.put(`${API_BASE}/wallets/${toW.id}`, {
                  name: toW.name,
                  balance: expectedAmount,
                  currency: toW.currency
                });
                fetchedWallets = fetchedWallets.map(w =>
                  String(w.id) === String(toW.id) ? { ...w, balance: expectedAmount } : w
                );
              }
            }
          }
        }

        setTransactions(fetchedTxs);
        setSelectedWrongIds([]);
        setWallets(fetchedWallets);
        if (fetchedWallets.length > 0 && !formData.wallet_id) {
          setFormData(prev => ({
            ...prev,
            wallet_id: fetchedWallets[0].id,
            to_wallet_id: fetchedWallets[1]?.id || ''
          }));
        }
        if (catRes.data.success) {
          setCategories(catRes.data.data);
        }
      } catch (error) {
        console.error('Lỗi khi tải dữ liệu:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [refreshTrigger, selectedMonth, selectedYear]);

  // Tự ẩn thông báo sau 6 giây
  useEffect(() => {
    if (!statusNotice) return;
    const timer = setTimeout(() => setStatusNotice(''), 6000);
    return () => clearTimeout(timer);
  }, [statusNotice]);

  const filteredCategories = categories.filter(cat => cat.type === formData.type);
  const selectedWalletObj = wallets.find(w => String(w.id) === String(formData.wallet_id));
  const selectedCurrency = selectedWalletObj?.currency || 'TWD';

  const targetWalletObj = wallets.find(w => String(w.id) === String(formData.to_wallet_id));
  const targetCurrency = targetWalletObj?.currency || selectedCurrency;
  const isCrossCurrencyTransfer = formData.type === 'TRANSFER' && formData.to_wallet_id && selectedCurrency !== targetCurrency;

  const onlineUnitRate = useMemo(
    () => getOnlineUnitRate(selectedCurrency, targetCurrency, rates),
    [selectedCurrency, targetCurrency, rates]
  );

  // Tự động gán tỷ giá mạng khi mở form hoặc đổi ví (nếu người dùng chưa tự chỉnh tỷ giá)
  useEffect(() => {
    if (formData.type === 'TRANSFER' && isCrossCurrencyTransfer && !manualRateOrAmount) {
      const nextRate = String(onlineUnitRate);
      const nextToAmount = computeConvertedByRate(formData.amount, onlineUnitRate, targetCurrency);
      setFormData(prev => ({
        ...prev,
        exchange_rate: nextRate,
        to_amount: nextToAmount
      }));
    }
  }, [formData.type, isCrossCurrencyTransfer, onlineUnitRate, targetCurrency, manualRateOrAmount]);

  // Lấy số tiền thực nhận và tỷ giá của 1 giao dịch chuyển khoản
  const getTransferConversionInfo = (tx, walletList = wallets) => {
    const fromWall = walletList.find(w => String(w.id) === String(tx.wallet_id));
    const toWall = walletList.find(w => String(w.id) === String(tx.to_wallet_id));
    const fromCurr = tx.currency || fromWall?.currency || 'TWD';
    const toCurr = tx.to_currency || toWall?.currency || fromCurr;
    const rawAmt = Number(tx.amount);

    const { cleanNote, metaToAmount, metaRate } = parseNoteMeta(tx.note);

    if (metaToAmount && metaToAmount > 0) {
      return {
        receivedAmount: metaToAmount,
        usedRate: metaRate || (rawAmt > 0 ? Number((metaToAmount / rawAmt).toFixed(2)) : null),
        cleanNote
      };
    }

    if (tx.to_amount && Number(tx.to_amount) > 0 && !(fromCurr !== toCurr && Number(tx.to_amount) === rawAmt)) {
      const dbToAmt = Number(tx.to_amount);
      return {
        receivedAmount: dbToAmt,
        usedRate: rawAmt > 0 ? Number((dbToAmt / rawAmt).toFixed(2)) : null,
        cleanNote
      };
    }

    const savedLocalAmt = Number(localStorage.getItem(`tx_to_amount_${tx.id}`));
    const savedLocalRate = Number(localStorage.getItem(`tx_rate_${tx.id}`));
    if (savedLocalAmt > 0) {
      return {
        receivedAmount: savedLocalAmt,
        usedRate: savedLocalRate || (rawAmt > 0 ? Number((savedLocalAmt / rawAmt).toFixed(2)) : null),
        cleanNote
      };
    }

    if (fromCurr !== toCurr) {
      const unitRate = getOnlineUnitRate(fromCurr, toCurr, rates);
      const autoAmt = Number(computeConvertedByRate(rawAmt, unitRate, toCurr)) || rawAmt;
      return {
        receivedAmount: autoAmt,
        usedRate: unitRate,
        cleanNote
      };
    }

    return {
      receivedAmount: rawAmt,
      usedRate: 1,
      cleanNote
    };
  };

  // === LỌC DANH SÁCH GIAO DỊCH THEO TỪ KHÓA, VÍ, LOẠI, DANH MỤC ===
  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (filterType !== 'ALL' && tx.type !== filterType) return false;
      if (
        filterWallet !== 'ALL' &&
        String(tx.wallet_id) !== String(filterWallet) &&
        String(tx.to_wallet_id) !== String(filterWallet)
      ) {
        return false;
      }
      if (filterCategory !== 'ALL' && String(tx.category_id) !== String(filterCategory)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const { cleanNote } = parseNoteMeta(tx.note);
        const matchNote = (cleanNote || '').toLowerCase().includes(q);
        const matchCat = (tx.category_name || '').toLowerCase().includes(q);
        const matchWallet = (tx.wallet_name || '').toLowerCase().includes(q);
        const matchAmount = String(tx.amount || '').includes(q);
        if (!matchNote && !matchCat && !matchWallet && !matchAmount) return false;
      }
      return true;
    });
  }, [transactions, filterType, filterWallet, filterCategory, searchQuery]);

  const isFiltering =
    searchQuery.trim() !== '' ||
    filterWallet !== 'ALL' ||
    filterType !== 'ALL' ||
    filterCategory !== 'ALL';

  const resetFilters = () => {
    setSearchQuery('');
    setFilterWallet('ALL');
    setFilterType('ALL');
    setFilterCategory('ALL');
  };

  // === CHỌN / BỎ CHỌN MỤC NHẬP SAI ===
  const toggleWrongSelect = (txId) => {
    setSelectedWrongIds((prev) =>
      prev.includes(txId) ? prev.filter((id) => id !== txId) : [...prev, txId]
    );
  };

  const allFilteredSelected =
    filteredTransactions.length > 0 &&
    filteredTransactions.every((tx) => selectedWrongIds.includes(tx.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedWrongIds([]);
    } else {
      setSelectedWrongIds(filteredTransactions.map((tx) => tx.id));
    }
  };

  // === HÀM XÓA ĐẢM BẢO 100% ĐỐI SOÁT SỐ DƯ VÍ TRƯỚC & SAU KHI XÓA ===
  const executeDeleteWithWalletSync = async (txList, shouldRefund) => {
    if (!txList.length || deleting) return;
    setDeleting(true);
    try {
      // 1. Lấy số dư thực tế mới nhất của toàn bộ ví TRƯỚC KHI XÓA
      const beforeRes = await axios.get(`${API_BASE}/wallets`);
      const walletsBefore = beforeRes.data?.success ? beforeRes.data.data : wallets;

      const expectedBalanceByWallet = {};
      const affectedWalletIds = new Set();
      walletsBefore.forEach((w) => {
        expectedBalanceByWallet[String(w.id)] = Number(w.balance);
      });

      // 2. Tính chính xác số dư ví kỳ vọng SAU KHI XÓA
      const refundSummaryParts = [];
      for (const tx of txList) {
        const wId = String(tx.wallet_id);
        affectedWalletIds.add(wId);
        if (tx.to_wallet_id) affectedWalletIds.add(String(tx.to_wallet_id));

        if (shouldRefund) {
          const amt = Number(tx.amount);
          const sourceW = walletsBefore.find((w) => String(w.id) === wId);
          if (tx.type === 'EXPENSE') {
            expectedBalanceByWallet[wId] = (expectedBalanceByWallet[wId] ?? 0) + amt;
            if (sourceW) refundSummaryParts.push(`+${formatMoney(amt, sourceW.currency)} vào ${sourceW.name}`);
          } else if (tx.type === 'INCOME') {
            expectedBalanceByWallet[wId] = (expectedBalanceByWallet[wId] ?? 0) - amt;
            if (sourceW) refundSummaryParts.push(`-${formatMoney(amt, sourceW.currency)} ở ${sourceW.name}`);
          } else if (tx.type === 'TRANSFER' && tx.to_wallet_id) {
            const toId = String(tx.to_wallet_id);
            const targetW = walletsBefore.find((w) => String(w.id) === toId);
            const { receivedAmount } = getTransferConversionInfo(tx, walletsBefore);
            expectedBalanceByWallet[wId] = (expectedBalanceByWallet[wId] ?? 0) + amt;
            expectedBalanceByWallet[toId] = (expectedBalanceByWallet[toId] ?? 0) - receivedAmount;
            if (sourceW) refundSummaryParts.push(`+${formatMoney(amt, sourceW.currency)} về ${sourceW.name}`);
            if (targetW) refundSummaryParts.push(`-${formatMoney(receivedAmount, targetW.currency)} từ ${targetW.name}`);
          }
        }
      }

      // 3. Xóa các giao dịch trên server
      for (const tx of txList) {
        await axios.delete(`${API_BASE}/transactions/${tx.id}?refund=${shouldRefund ? 'true' : 'false'}`);
        localStorage.removeItem(`tx_to_amount_${tx.id}`);
        localStorage.removeItem(`tx_rate_${tx.id}`);
      }

      // 4. Đọc lại số dư ví SAU KHI XÓA và tự động đồng bộ nếu bị lệch (đảm bảo 100% hoàn đúng tiền hoặc giữ nguyên ví)
      const afterRes = await axios.get(`${API_BASE}/wallets`);
      const walletsAfter = afterRes.data?.success ? afterRes.data.data : [];

      for (const wId of affectedWalletIds) {
        const actualW = walletsAfter.find((w) => String(w.id) === wId);
        if (!actualW) continue;
        const expectedBal = expectedBalanceByWallet[wId];
        if (expectedBal !== undefined && Math.abs(Number(actualW.balance) - expectedBal) > 0.01) {
          await axios.put(`${API_BASE}/wallets/${actualW.id}`, {
            name: actualW.name,
            balance: expectedBal,
            currency: actualW.currency
          });
        }
      }

      setDeleteTargetTx(null);
      setSelectedWrongIds([]);
      setRefreshTrigger((prev) => prev + 1);

      if (shouldRefund) {
        const detailText = refundSummaryParts.length <= 2
          ? ` (${refundSummaryParts.join(', ')})`
          : '';
        setStatusNotice(`✅ Đã xóa ${txList.length} giao dịch nhập sai và hoàn tiền về ví thành công${detailText}!`);
      } else {
        setStatusNotice(`✅ Đã xóa ${txList.length} dòng lịch sử giao dịch (giữ nguyên số dư các ví).`);
      }
    } catch (error) {
      alert('Lỗi khi xóa: ' + (error.response?.data?.message || error.message));
    } finally {
      setDeleting(false);
    }
  };

  // Mở modal xác nhận xóa 1 dòng
  const openDeleteModal = (tx) => {
    setDeleteTargetTx(tx);
    setDeleteRefundChecked(true); // Mặc định tích "Nhập sai -> Hoàn lại tiền về ví"
  };

  // Xóa hàng loạt các mục đã tích chọn "Nhập sai"
  const handleBulkDeleteWrong = async (shouldRefund) => {
    const targetList = transactions.filter((tx) => selectedWrongIds.includes(tx.id));
    if (targetList.length === 0) return;

    const msg = shouldRefund
      ? `Xóa ${targetList.length} giao dịch đã đánh dấu "Nhập sai" và HOÀN LẠI TIỀN về ví tương ứng?`
      : `Chỉ xóa ${targetList.length} dòng lịch sử này và GIỮ NGUYÊN số dư ví hiện tại?`;

    if (window.confirm(msg)) {
      await executeDeleteWithWalletSync(targetList, shouldRefund);
    }
  };

  // ==========================================
  // --- 1. HÀM XUẤT EXCEL ---
  // ==========================================
  const handleExportExcel = () => {
    if (filteredTransactions.length === 0) {
      alert('Không có dữ liệu để xuất!');
      return;
    }

    const excelData = filteredTransactions.map((tx, index) => {
      const fromWall = wallets.find(w => String(w.id) === String(tx.wallet_id));
      const toWall = wallets.find(w => String(w.id) === String(tx.to_wallet_id));
      const fromCurr = tx.currency || fromWall?.currency || 'TWD';
      const toCurr = tx.to_currency || toWall?.currency || fromCurr;
      const { receivedAmount, usedRate, cleanNote } = getTransferConversionInfo(tx);
      return {
        'STT': index + 1,
        'Ngày giao dịch': new Date(tx.transaction_date).toLocaleDateString('zh-TW'),
        'Loại': tx.type === 'EXPENSE' ? 'Khoản chi (-)' : tx.type === 'INCOME' ? 'Khoản thu (+)' : 'Chuyển khoản (⇄)',
        'Danh mục': tx.type === 'TRANSFER' ? 'Chuyển khoản' : (tx.category_name || 'Khác'),
        'Số tiền': tx.type === 'EXPENSE' ? -Number(tx.amount) : Number(tx.amount),
        'Tiền tệ': fromCurr,
        'Tỷ giá quy đổi': tx.type === 'TRANSFER' && fromCurr !== toCurr ? usedRate : '',
        'Số tiền ví nhận': tx.type === 'TRANSFER' ? receivedAmount : '',
        'Tiền tệ ví nhận': tx.type === 'TRANSFER' ? toCurr : '',
        'Ví': tx.wallet_name + (tx.to_wallet_name ? ` ➔ ${tx.to_wallet_name}` : ''),
        'Ghi chú': cleanNote || ''
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, `Tháng ${selectedMonth}-${selectedYear}`);
    XLSX.writeFile(workbook, `LichSuGiaoDich_${selectedMonth}_${selectedYear}.xlsx`);
  };

  // ==========================================
  // --- 2. HÀM NHẬP EXCEL ---
  // ==========================================
  const handleImportExcel = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const data = evt.target.result;
        const workbook = XLSX.read(data, { type: 'binary' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const jsonData = XLSX.utils.sheet_to_json(worksheet);

        if (jsonData.length === 0) {
          alert('File Excel trống!');
          return;
        }

        let successCount = 0;
        
        for (const row of jsonData) {
          const amountRaw = Number(row['Số tiền'] ?? row['Số tiền (TWD)']);
          if (isNaN(amountRaw) || amountRaw === 0) continue;

          const type = amountRaw < 0 ? 'EXPENSE' : 'INCOME';
          const amount = Math.abs(amountRaw);

          const walletName = row['Ví'] ? String(row['Ví']).split(' ➔ ')[0].trim() : '';
          const matchedWallet = wallets.find(w => w.name === walletName) || wallets[0];

          const catName = row['Danh mục'];
          const matchedCat = categories.find(c => c.name === catName) || categories[0];

          let txDate = new Date().toISOString().split('T')[0];
          if (row['Ngày giao dịch']) {
            const parsedDate = new Date(row['Ngày giao dịch']);
            if (!isNaN(parsedDate)) {
              txDate = parsedDate.toISOString().split('T')[0];
            }
          }

          const payload = {
            amount,
            type,
            wallet_id: matchedWallet?.id,
            category_id: matchedCat?.id,
            transaction_date: txDate,
            note: row['Ghi chú'] || 'Import từ Excel'
          };

          await axios.post(`${API_BASE}/transactions`, payload);
          successCount++;
        }

        alert(`🎉 Đã nhập thành công ${successCount} giao dịch từ file Excel!`);
        setRefreshTrigger(prev => prev + 1);
      } catch (error) {
        console.error(error);
        alert('Có lỗi xảy ra khi đọc file Excel! Vui lòng đảm bảo file đúng định dạng.');
      }
      
      e.target.value = null; 
    };
    
    reader.readAsBinaryString(file);
  };

  // --- CÁC HÀM XỬ LÝ FORM CRUD ---
  const handleEdit = (tx) => {
    const fromWall = wallets.find(w => String(w.id) === String(tx.wallet_id));
    const toWall = wallets.find(w => String(w.id) === String(tx.to_wallet_id));
    const fromCurr = tx.currency || fromWall?.currency || 'TWD';
    const toCurr = tx.to_currency || toWall?.currency || fromCurr;
    const cleanAmount = Number(tx.amount);

    const { receivedAmount, usedRate, cleanNote } = getTransferConversionInfo(tx);
    const hasCustomConversion =
      tx.type === 'TRANSFER' &&
      fromCurr !== toCurr &&
      receivedAmount > 0 &&
      receivedAmount !== cleanAmount;

    const initialRate = hasCustomConversion && usedRate
      ? usedRate
      : getOnlineUnitRate(fromCurr, toCurr, rates);

    const initialToAmount = hasCustomConversion
      ? String(receivedAmount)
      : computeConvertedByRate(cleanAmount, initialRate, toCurr);

    setManualRateOrAmount(Boolean(hasCustomConversion));
    setFormData({
      amount: String(cleanAmount),
      exchange_rate: String(initialRate),
      to_amount: initialToAmount,
      type: tx.type,
      wallet_id: tx.wallet_id,
      to_wallet_id: tx.to_wallet_id || '',
      category_id: tx.category_id || '',
      transaction_date: new Date(tx.transaction_date).toISOString().split('T')[0],
      note: cleanNote || ''
    });
    setEditingId(tx.id); 
    setIsModalOpen(true);
  };

  const closeAndResetForm = () => {
    setIsModalOpen(false);
    setEditingId(null);
    setManualRateOrAmount(false);
    setFormData(prev => ({
      ...prev,
      amount: '',
      exchange_rate: '',
      to_amount: '',
      note: '',
      type: 'EXPENSE',
      to_wallet_id: wallets.find(w => String(w.id) !== String(prev.wallet_id))?.id || '',
      category_id: '',
      transaction_date: new Date().toISOString().split('T')[0]
    }));
  };

  // Khi người dùng thay đổi Số tiền gửi (amount)
  const handleAmountChange = (val) => {
    const currentRate = Number(formData.exchange_rate) || onlineUnitRate;
    const nextToAmount =
      formData.type === 'TRANSFER' && isCrossCurrencyTransfer
        ? computeConvertedByRate(val, currentRate, targetCurrency)
        : val;
    setFormData(prev => ({
      ...prev,
      amount: val,
      exchange_rate: prev.exchange_rate || String(currentRate),
      to_amount: nextToAmount
    }));
  };

  // Khi người dùng thay đổi Tỷ giá (exchange_rate) -> Tự động tính lại Số tiền thực nhận
  const handleRateChange = (val) => {
    setManualRateOrAmount(true);
    const nextToAmount = computeConvertedByRate(formData.amount, val, targetCurrency);
    setFormData(prev => ({
      ...prev,
      exchange_rate: val,
      to_amount: nextToAmount
    }));
  };

  // Khi người dùng thay đổi Số tiền thực nhận (to_amount) -> Tự động tính ngược lại Tỷ giá
  const handleToAmountChange = (val) => {
    setManualRateOrAmount(true);
    const amt = Number(formData.amount);
    const rec = Number(val);
    const calcRate = amt > 0 && rec > 0
      ? String(Number((rec / amt).toFixed(4)))
      : formData.exchange_rate;
    setFormData(prev => ({
      ...prev,
      to_amount: val,
      exchange_rate: calcRate
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const cleanAmount = Number(formData.amount);
      const activeRate = Number(formData.exchange_rate) || onlineUnitRate;
      const finalToAmount = formData.type === 'TRANSFER'
        ? Number(
            isCrossCurrencyTransfer
              ? (formData.to_amount || computeConvertedByRate(cleanAmount, activeRate, targetCurrency))
              : cleanAmount
          )
        : null;

      // Nhúng thông tin quy đổi vào note nếu là chuyển khoản khác tiền tệ để đồng bộ trên mọi thiết bị
      const noteToSave =
        formData.type === 'TRANSFER' && isCrossCurrencyTransfer
          ? buildNoteWithMeta(formData.note, finalToAmount, activeRate)
          : (formData.note || '');

      const payload = {
        ...formData,
        amount: cleanAmount,
        to_wallet_id: formData.type === 'TRANSFER' ? formData.to_wallet_id : null,
        to_amount: finalToAmount,
        note: noteToSave,
        category_id: formData.type === 'TRANSFER' ? null : (formData.category_id || (filteredCategories[0]?.id ?? null))
      };

      if (editingId) {
        const oldTx = transactions.find(t => String(t.id) === String(editingId));
        const res = await axios.put(`${API_BASE}/transactions/${editingId}`, payload);

        if (formData.type === 'TRANSFER' && finalToAmount) {
          localStorage.setItem(`tx_to_amount_${editingId}`, String(finalToAmount));
          localStorage.setItem(`tx_rate_${editingId}`, String(activeRate));
        }

        // Nếu Backend trên Render chưa kịp cập nhật bản mới (không trả về to_amount), Frontend chủ động đồng bộ số dư Ví qua API /wallets/:id
        if (formData.type === 'TRANSFER' && targetWalletObj && res.data?.to_amount === undefined) {
          const oldAmount = oldTx ? Number(oldTx.amount) : cleanAmount;
          const curTargetBalance = Number(targetWalletObj.balance);
          const oldAddedToTarget = curTargetBalance === oldAmount
            ? oldAmount
            : (oldTx ? getTransferConversionInfo(oldTx).receivedAmount : oldAmount);

          const nextTargetBalance = curTargetBalance - oldAddedToTarget + finalToAmount;
          await axios.put(`${API_BASE}/wallets/${targetWalletObj.id}`, {
            name: targetWalletObj.name,
            balance: nextTargetBalance,
            currency: targetWalletObj.currency
          });

          if (oldTx && selectedWalletObj && String(oldTx.wallet_id) === String(selectedWalletObj.id) && oldAmount !== cleanAmount) {
            const nextSourceBalance = Number(selectedWalletObj.balance) + oldAmount - cleanAmount;
            await axios.put(`${API_BASE}/wallets/${selectedWalletObj.id}`, {
              name: selectedWalletObj.name,
              balance: nextSourceBalance,
              currency: selectedWalletObj.currency
            });
          }
        }
      } else {
        const res = await axios.post(`${API_BASE}/transactions`, payload);
        const createdId = res.data?.data?.id;
        if (createdId && formData.type === 'TRANSFER' && finalToAmount) {
          localStorage.setItem(`tx_to_amount_${createdId}`, String(finalToAmount));
          localStorage.setItem(`tx_rate_${createdId}`, String(activeRate));
        }

        // Nếu Backend trên Render chưa trả về to_amount (chỉ mới cộng cleanAmount vào ví nhận), Frontend cập nhật lại đúng số tiền quy đổi cho ví nhận
        if (
          formData.type === 'TRANSFER' &&
          isCrossCurrencyTransfer &&
          targetWalletObj &&
          res.data?.data?.to_amount === undefined
        ) {
          const nextTargetBalance = Number(targetWalletObj.balance) + finalToAmount;
          await axios.put(`${API_BASE}/wallets/${targetWalletObj.id}`, {
            name: targetWalletObj.name,
            balance: nextTargetBalance,
            currency: targetWalletObj.currency
          });
        }
      }
      closeAndResetForm();
      setRefreshTrigger(prev => prev + 1);
    } catch (error) {
      alert('Lỗi: ' + (error.response?.data?.message || error.message));
    }
  };

  // Hiển thị số tiền giao dịch (nếu chuyển khoản khác ngoại tệ thì hiện cả số tiền trừ, số tiền nhận và tỷ giá)
  const renderTransactionAmount = (tx) => {
    const fromWall = wallets.find(w => String(w.id) === String(tx.wallet_id));
    const toWall = wallets.find(w => String(w.id) === String(tx.to_wallet_id));
    const fromCurr = tx.currency || fromWall?.currency || 'TWD';
    const toCurr = tx.to_currency || toWall?.currency || fromCurr;

    if (tx.type === 'TRANSFER' && toCurr !== fromCurr) {
      const { receivedAmount, usedRate } = getTransferConversionInfo(tx);
      return (
        <div className="flex flex-col items-end">
          <span className="text-red-500 text-xs sm:text-sm">-{formatMoney(tx.amount, fromCurr)}</span>
          <span className="text-green-600 text-sm sm:text-base font-bold">+{formatMoney(receivedAmount, toCurr)}</span>
          {usedRate && (
            <span className="text-[11px] font-medium text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded mt-0.5">
              Tỷ giá: 1 {fromCurr} = {usedRate.toLocaleString('vi-VN')} {toCurr}
            </span>
          )}
        </div>
      );
    }
    return (
      <span>
        {tx.type === 'EXPENSE' ? '-' : tx.type === 'INCOME' ? '+' : '⇄ '}
        {formatMoney(tx.amount, fromCurr)}
      </span>
    );
  };

  // Tính xem trước tác động số dư ví trong Modal xác nhận xóa
  const deletePreview = useMemo(() => {
    if (!deleteTargetTx) return null;
    const sourceW = wallets.find(w => String(w.id) === String(deleteTargetTx.wallet_id));
    const targetW = wallets.find(w => String(w.id) === String(deleteTargetTx.to_wallet_id));
    const amt = Number(deleteTargetTx.amount);

    if (!sourceW) return null;
    const beforeSource = Number(sourceW.balance);
    if (deleteTargetTx.type === 'EXPENSE') {
      return {
        summary: `Ví ${sourceW.name}: ${formatMoney(beforeSource, sourceW.currency)} ➔ ${formatMoney(beforeSource + amt, sourceW.currency)} (+${formatMoney(amt, sourceW.currency)})`
      };
    }
    if (deleteTargetTx.type === 'INCOME') {
      return {
        summary: `Ví ${sourceW.name}: ${formatMoney(beforeSource, sourceW.currency)} ➔ ${formatMoney(beforeSource - amt, sourceW.currency)} (-${formatMoney(amt, sourceW.currency)})`
      };
    }
    if (deleteTargetTx.type === 'TRANSFER' && targetW) {
      const { receivedAmount } = getTransferConversionInfo(deleteTargetTx);
      const beforeTarget = Number(targetW.balance);
      return {
        summary: `Ví ${sourceW.name} (+${formatMoney(amt, sourceW.currency)}) và Ví ${targetW.name} (-${formatMoney(receivedAmount, targetW.currency)})`,
        beforeTarget
      };
    }
    return null;
  }, [deleteTargetTx, wallets]);

  return (
    <div>
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-4 sm:mb-5 gap-3 sm:gap-4">
        <h2 className="text-2xl sm:text-3xl font-bold text-gray-800">Lịch sử giao dịch</h2>
        
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 w-full lg:w-auto">
          <div className="col-span-2 sm:col-span-1 flex justify-center gap-2 bg-white px-3 py-2 rounded-lg shadow-xs border border-gray-200">
            <select 
              className="p-0.5 text-sm sm:text-base border-none outline-none bg-transparent font-medium text-gray-700 cursor-pointer"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <option key={m} value={m}>Tháng {m}</option>
              ))}
            </select>
            <div className="w-px bg-gray-300 my-1"></div>
            <select 
              className="p-0.5 text-sm sm:text-base border-none outline-none bg-transparent font-medium text-gray-700 cursor-pointer"
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
            >
              {[2025, 2026, 2027].map(y => (
                <option key={y} value={y}>Năm {y}</option>
              ))}
            </select>
          </div>

          {/* INPUT FILE ẨN */}
          <input 
            type="file" 
            accept=".xlsx, .xls" 
            className="hidden" 
            ref={fileInputRef} 
            onChange={handleImportExcel} 
          />

          {/* NÚT IMPORT */}
          <button 
            onClick={() => fileInputRef.current.click()}
            className="bg-yellow-500 hover:bg-yellow-600 text-white px-3 sm:px-4 py-2 rounded-lg text-sm sm:text-base font-medium transition shadow-xs whitespace-nowrap flex items-center justify-center gap-1.5"
          >
            📤 Nhập Excel
          </button>

          {/* NÚT EXPORT */}
          <button 
            onClick={handleExportExcel}
            className="bg-green-600 hover:bg-green-700 text-white px-3 sm:px-4 py-2 rounded-lg text-sm sm:text-base font-medium transition shadow-xs whitespace-nowrap flex items-center justify-center gap-1.5"
          >
            📥 Xuất Excel
          </button>

          <button 
            onClick={() => setIsModalOpen(true)}
            className="col-span-2 sm:col-span-1 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 sm:py-2 rounded-lg text-sm sm:text-base font-medium transition shadow-xs whitespace-nowrap text-center"
          >
            + Thêm giao dịch
          </button>
        </div>
      </div>

      {/* THÔNG BÁO KẾT QUẢ HOÀN TIỀN */}
      {statusNotice && (
        <div className="mb-4 bg-green-50 border border-green-200 text-green-800 px-4 py-3 rounded-xl text-sm font-medium flex items-center justify-between gap-2 shadow-xs">
          <span>{statusNotice}</span>
          <button onClick={() => setStatusNotice('')} className="text-green-600 hover:text-green-800 font-bold">✕</button>
        </div>
      )}

      {/* --- THANH TÌM KIẾM & LỌC NHANH --- */}
      <div className="bg-white p-3.5 sm:p-4 rounded-xl shadow-xs border border-gray-100 mb-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* Ô tìm kiếm từ khóa */}
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">🔍</span>
            <input
              type="text"
              placeholder="Tìm ghi chú, danh mục, số tiền..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg outline-none focus:border-blue-500"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {/* Lọc theo Ví */}
          <select
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none bg-white focus:border-blue-500 cursor-pointer"
            value={filterWallet}
            onChange={(e) => setFilterWallet(e.target.value)}
          >
            <option value="ALL">🏦 Tất cả các ví</option>
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                Ví: {w.name} ({w.currency})
              </option>
            ))}
          </select>

          {/* Lọc theo Loại */}
          <select
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none bg-white focus:border-blue-500 cursor-pointer"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
          >
            <option value="ALL">📊 Tất cả loại giao dịch</option>
            <option value="EXPENSE">➖ Khoản chi</option>
            <option value="INCOME">➕ Khoản thu</option>
            <option value="TRANSFER">⇄ Chuyển khoản</option>
          </select>

          {/* Lọc theo Danh mục */}
          <select
            className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg outline-none bg-white focus:border-blue-500 cursor-pointer"
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
          >
            <option value="ALL">🗂️ Tất cả danh mục</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {renderIcon(cat.icon)} {cat.name}
              </option>
            ))}
          </select>
        </div>

        {isFiltering && (
          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-gray-100 text-xs sm:text-sm">
            <span className="text-gray-500">
              Tìm thấy <strong className="text-blue-600">{filteredTransactions.length}</strong> / {transactions.length} giao dịch
            </span>
            <button
              onClick={resetFilters}
              className="text-red-500 hover:underline font-medium"
            >
              ✕ Xóa bộ lọc
            </button>
          </div>
        )}
      </div>

      {/* --- THANH THAO TÁC KHI ĐÃ TÍCH CHỌN CÁC MỤC NHẬP SAI --- */}
      {selectedWrongIds.length > 0 && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="text-sm text-red-900">
            Đã tích chọn <strong className="text-red-600">{selectedWrongIds.length}</strong> mục nhập sai
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              disabled={deleting}
              onClick={() => handleBulkDeleteWrong(true)}
              className="flex-1 sm:flex-none bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold px-3.5 py-2 rounded-lg transition shadow-xs"
            >
              {deleting ? 'Đang xử lý...' : '🔄 Xóa & Hoàn tiền về ví'}
            </button>
            <button
              disabled={deleting}
              onClick={() => handleBulkDeleteWrong(false)}
              className="flex-1 sm:flex-none bg-white hover:bg-gray-100 border border-gray-300 text-gray-700 text-xs sm:text-sm font-medium px-3 py-2 rounded-lg transition"
            >
              Chỉ xóa lịch sử
            </button>
            <button
              onClick={() => setSelectedWrongIds([])}
              className="text-xs sm:text-sm text-gray-500 hover:text-gray-800 px-2 py-2"
            >
              Bỏ chọn
            </button>
          </div>
        </div>
      )}
      
      {/* --- PHẦN DANH SÁCH GIAO DỊCH --- */}
      <div className="bg-white rounded-xl shadow-xs border border-gray-100 overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-gray-500">Đang tải dữ liệu...</div>
        ) : filteredTransactions.length === 0 ? (
          <div className="p-8 text-center text-gray-500 text-sm sm:text-base">
            {isFiltering
              ? 'Không tìm thấy giao dịch nào khớp với bộ lọc hiện tại.'
              : `Bạn chưa có giao dịch nào trong Tháng ${selectedMonth}/${selectedYear}.`}
          </div>
        ) : (
          <>
            {/* GIAO DIỆN THẺ TRÊN ĐIỆN THOẠI (Mobile Card View) */}
            <div className="divide-y divide-gray-100 md:hidden">
              {filteredTransactions.map((tx) => {
                const { cleanNote } = parseNoteMeta(tx.note);
                const isMarkedWrong = selectedWrongIds.includes(tx.id);
                return (
                  <div
                    key={tx.id}
                    className={`p-4 flex items-start justify-between gap-2.5 transition ${
                      isMarkedWrong ? 'bg-red-50/60' : 'hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <label className="flex flex-col items-center pt-1 cursor-pointer shrink-0" title="Tích chọn nhập sai">
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-red-600 cursor-pointer"
                          checked={isMarkedWrong}
                          onChange={() => toggleWrongSelect(tx.id)}
                        />
                        <span className="text-[9px] text-gray-400 mt-0.5">Sai</span>
                      </label>

                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center text-base shrink-0"
                        style={{ backgroundColor: `${tx.category_color || '#3b82f6'}18` }}
                      >
                        {tx.type === 'TRANSFER' ? '⇄' : renderIcon(tx.category_icon)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-800 truncate" style={{ color: tx.category_color || '#1f2937' }}>
                          {tx.type === 'TRANSFER' ? 'Chuyển khoản' : (tx.category_name || 'Khác')}
                        </p>
                        <p className="text-xs text-gray-500 mt-0.5 truncate">
                          {tx.wallet_name} {tx.to_wallet_name ? `➔ ${tx.to_wallet_name}` : ''} • {new Date(tx.transaction_date).toLocaleDateString('zh-TW')}
                        </p>
                        {cleanNote && (
                          <p className="text-xs text-gray-400 mt-1 break-words">{cleanNote}</p>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex flex-col items-end">
                      <div className={`font-bold text-sm sm:text-base whitespace-nowrap ${
                        tx.type === 'EXPENSE' ? 'text-red-500' : tx.type === 'INCOME' ? 'text-green-600' : 'text-blue-600'
                      }`}>
                        {renderTransactionAmount(tx)}
                      </div>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          onClick={() => handleEdit(tx)}
                          className="p-1.5 rounded-md bg-gray-50 text-gray-500 hover:text-blue-600 active:bg-blue-50 text-xs"
                          aria-label="Sửa"
                        >
                          ✏️
                        </button>
                        <button
                          onClick={() => openDeleteModal(tx)}
                          className="p-1.5 rounded-md bg-gray-50 text-gray-500 hover:text-red-600 active:bg-red-50 text-xs"
                          aria-label="Xóa"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* GIAO DIỆN BẢNG TRÊN MÁY TÍNH (Desktop Table View) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 border-b">
                    <th className="p-4 font-medium whitespace-nowrap w-24 text-center">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs text-gray-500">
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-red-600 cursor-pointer"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                        />
                        <span>Nhập sai</span>
                      </label>
                    </th>
                    <th className="p-4 font-medium whitespace-nowrap">Ngày</th>
                    <th className="p-4 font-medium whitespace-nowrap">Danh mục</th>
                    <th className="p-4 font-medium whitespace-nowrap">Ví</th>
                    <th className="p-4 font-medium min-w-[150px]">Ghi chú</th>
                    <th className="p-4 font-medium text-right whitespace-nowrap">Số tiền</th>
                    <th className="p-4 font-medium text-center whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.map((tx) => {
                    const { cleanNote } = parseNoteMeta(tx.note);
                    const isMarkedWrong = selectedWrongIds.includes(tx.id);
                    return (
                      <tr
                        key={tx.id}
                        className={`border-b transition ${isMarkedWrong ? 'bg-red-50/70' : 'hover:bg-gray-50'}`}
                      >
                        <td className="p-4 text-center">
                          <input
                            type="checkbox"
                            className="w-4 h-4 accent-red-600 cursor-pointer"
                            checked={isMarkedWrong}
                            onChange={() => toggleWrongSelect(tx.id)}
                            title="Tích chọn nếu giao dịch này bị nhập sai để xóa và hoàn tiền"
                          />
                        </td>
                        <td className="p-4 text-gray-700 whitespace-nowrap">
                          {new Date(tx.transaction_date).toLocaleDateString('zh-TW')}
                        </td>
                        <td className="p-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className="text-xl">{tx.type === 'TRANSFER' ? '⇄' : renderIcon(tx.category_icon)}</span>
                            <span className="font-medium" style={{ color: tx.category_color || '#374151' }}>
                              {tx.type === 'TRANSFER' ? 'Chuyển khoản' : (tx.category_name || 'Khác')}
                            </span>
                          </div>
                        </td>
                        <td className="p-4 text-gray-600 whitespace-nowrap">
                          {tx.wallet_name} {tx.to_wallet_name ? ` ➔ ${tx.to_wallet_name}` : ''}
                        </td>
                        <td className="p-4 text-gray-500 text-sm">{cleanNote}</td>
                        <td className={`p-4 font-bold text-right whitespace-nowrap ${tx.type === 'EXPENSE' ? 'text-red-500' : tx.type === 'INCOME' ? 'text-green-500' : 'text-blue-500'}`}>
                          {renderTransactionAmount(tx)}
                        </td>
                        <td className="p-4 text-center whitespace-nowrap">
                          <button onClick={() => handleEdit(tx)} className="text-gray-400 hover:text-blue-500 transition mr-3">✏️</button>
                          <button onClick={() => openDeleteModal(tx)} className="text-gray-400 hover:text-red-500 transition">🗑️</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* --- MODAL XÁC NHẬN XÓA + TÍCH CHỌN NHẬP SAI HOÀN TIỀN --- */}
      {deleteTargetTx && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-lg sm:text-xl font-bold text-gray-800 mb-2">Xác nhận xóa giao dịch</h3>
            <div className="bg-gray-50 rounded-xl p-3.5 mb-4 text-sm space-y-1 border border-gray-100">
              <div className="flex justify-between">
                <span className="text-gray-500">Danh mục:</span>
                <strong className="text-gray-800">
                  {deleteTargetTx.type === 'TRANSFER' ? 'Chuyển khoản' : (deleteTargetTx.category_name || 'Khác')}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Ví:</span>
                <span className="text-gray-700 font-medium">
                  {deleteTargetTx.wallet_name}{deleteTargetTx.to_wallet_name ? ` ➔ ${deleteTargetTx.to_wallet_name}` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Số tiền:</span>
                <strong className={deleteTargetTx.type === 'EXPENSE' ? 'text-red-600' : 'text-green-600'}>
                  {formatMoney(deleteTargetTx.amount, deleteTargetTx.currency)}
                </strong>
              </div>
            </div>

            {/* Ô TÍCH ĐÁNH DẤU NHẬP SAI ĐỂ HOÀN TIỀN */}
            <label
              className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition mb-4 ${
                deleteRefundChecked
                  ? 'bg-green-50 border-green-300'
                  : 'bg-gray-50 border-gray-200'
              }`}
            >
              <input
                type="checkbox"
                className="mt-1 w-4 h-4 accent-green-600"
                checked={deleteRefundChecked}
                onChange={(e) => setDeleteRefundChecked(e.target.checked)}
              />
              <div className="text-xs sm:text-sm">
                <p className="font-bold text-gray-800">
                  🔄 Giao dịch bị nhập sai — Hoàn lại tiền về ví
                </p>
                {deleteRefundChecked && deletePreview ? (
                  <p className="text-xs text-green-700 mt-1 font-medium">
                    {deletePreview.summary}
                  </p>
                ) : (
                  <p className="text-xs text-gray-500 mt-1">
                    Nếu bỏ tích: chỉ xóa dòng lịch sử này và <strong>giữ nguyên số dư ví hiện tại</strong>.
                  </p>
                )}
              </div>
            </label>

            <div className="flex gap-3">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTargetTx(null)}
                className="flex-1 px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-medium"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => executeDeleteWithWalletSync([deleteTargetTx], deleteRefundChecked)}
                className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-lg font-semibold"
              >
                {deleting ? 'Đang xóa...' : (deleteRefundChecked ? 'Xóa & Hoàn tiền' : 'Chỉ xóa lịch sử')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- MODAL FORM THÊM / SỬA --- */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl p-5 sm:p-6 w-full max-w-md shadow-2xl my-auto">
            <h3 className="text-xl font-bold text-gray-800 mb-4">{editingId ? 'Sửa giao dịch' : 'Thêm giao dịch mới'}</h3>
            <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Loại giao dịch</label>
                <select 
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                  value={formData.type}
                  onChange={(e) => {
                    const nextType = e.target.value;
                    const defaultToWallet = wallets.find(w => String(w.id) !== String(formData.wallet_id))?.id || '';
                    setManualRateOrAmount(false);
                    setFormData({
                      ...formData,
                      type: nextType,
                      category_id: '',
                      to_wallet_id: nextType === 'TRANSFER' ? (formData.to_wallet_id || defaultToWallet) : ''
                    });
                  }}
                >
                  <option value="EXPENSE">Khoản chi (-)</option>
                  <option value="INCOME">Khoản thu (+)</option>
                  <option value="TRANSFER">Chuyển khoản giữa các ví (⇄)</option>
                </select>
              </div>
              {formData.type !== 'TRANSFER' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Danh mục</label>
                  <select 
                    className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                    value={formData.category_id}
                    onChange={(e) => setFormData({...formData, category_id: e.target.value})}
                    required
                  >
                    <option value="">-- Chọn danh mục --</option>
                    {filteredCategories.map(cat => (
                      <option key={cat.id} value={cat.id}>{renderIcon(cat.icon)} {cat.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Từ ví</label>
                <select 
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                  value={formData.wallet_id}
                  onChange={(e) => {
                    const nextWalletId = e.target.value;
                    const nextToWalletId =
                      String(formData.to_wallet_id) === String(nextWalletId)
                        ? (wallets.find(w => String(w.id) !== String(nextWalletId))?.id || '')
                        : formData.to_wallet_id;
                    setManualRateOrAmount(false);
                    setFormData({...formData, wallet_id: nextWalletId, to_wallet_id: nextToWalletId});
                  }}
                >
                  {wallets.map(w => (
                    <option key={w.id} value={w.id}>{w.name} (Dư: {formatMoney(w.balance, w.currency)})</option>
                  ))}
                </select>
              </div>
              {formData.type === 'TRANSFER' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Đến ví nhận</label>
                  <select 
                    className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                    value={formData.to_wallet_id}
                    onChange={(e) => {
                      setManualRateOrAmount(false);
                      setFormData({...formData, to_wallet_id: e.target.value});
                    }}
                    required
                  >
                    <option value="">-- Chọn ví nhận --</option>
                    {wallets
                      .filter(w => String(w.id) !== String(formData.wallet_id))
                      .map(w => (
                        <option key={w.id} value={w.id}>{w.name} (Dư: {formatMoney(w.balance, w.currency)})</option>
                      ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {formData.type === 'TRANSFER' ? `Số tiền chuyển đi (${selectedCurrency})` : `Số tiền (${selectedCurrency})`}
                </label>
                <input 
                  type="number" 
                  step="any"
                  required min="1"
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                  value={formData.amount}
                  onChange={(e) => handleAmountChange(e.target.value)}
                />
              </div>

              {/* KHUNG TÙY CHỈNH TỶ GIÁ & QUY ĐỔI NGOẠI TỆ KHI CHUYỂN GIỮA 2 VÍ KHÁC TIỀN TỆ (VD: TWD -> VND) */}
              {isCrossCurrencyTransfer && (
                <div className="bg-blue-50/80 p-3.5 sm:p-4 rounded-xl border border-blue-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-bold text-blue-900">
                      💱 Quy đổi ngoại tệ ({selectedCurrency} ➔ {targetCurrency})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setManualRateOrAmount(false);
                        const nextRate = String(onlineUnitRate);
                        const nextTo = computeConvertedByRate(formData.amount, onlineUnitRate, targetCurrency);
                        setFormData(prev => ({
                          ...prev,
                          exchange_rate: nextRate,
                          to_amount: nextTo
                        }));
                      }}
                      className="text-xs bg-white hover:bg-blue-100 text-blue-700 font-medium px-2.5 py-1 rounded-md border border-blue-200 transition"
                    >
                      🔄 Lấy tỷ giá mạng ({onlineUnitRate})
                    </button>
                  </div>

                  {/* Ô 1: TỶ GIÁ QUY ĐỔI (1 TWD = ? VND) */}
                  <div>
                    <label className="block text-xs font-medium text-blue-800 mb-1">
                      Tỷ giá cửa hàng / ngân hàng (1 {selectedCurrency} = ? {targetCurrency})
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        step="any"
                        required
                        min="0.0001"
                        placeholder={`VD: ${onlineUnitRate}`}
                        className="w-full border border-blue-300 bg-white rounded-lg p-2.5 pr-16 outline-none font-semibold text-blue-900 focus:ring-2 focus:ring-blue-500"
                        value={formData.exchange_rate}
                        onChange={(e) => handleRateChange(e.target.value)}
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-blue-500">
                        {targetCurrency}/{selectedCurrency}
                      </span>
                    </div>
                  </div>

                  {/* Ô 2: SỐ TIỀN THỰC NHẬN TẠI VÍ ĐÍCH */}
                  <div>
                    <label className="block text-xs font-medium text-blue-800 mb-1">
                      Số tiền thực nhận tại ví {targetWalletObj?.name} ({targetCurrency})
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      min="1"
                      className="w-full border border-blue-300 bg-white rounded-lg p-2.5 outline-none font-bold text-green-700 text-base focus:ring-2 focus:ring-blue-500"
                      value={formData.to_amount}
                      onChange={(e) => handleToAmountChange(e.target.value)}
                    />
                  </div>

                  <div className="text-xs text-blue-800 bg-white/80 p-2 rounded-lg border border-blue-100 flex justify-between items-center">
                    <span>Thực cộng vào ví nhận:</span>
                    <strong className="text-green-700 text-sm">
                      +{formatMoney(formData.to_amount || 0, targetCurrency)}
                    </strong>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Ngày giao dịch</label>
                <input 
                  type="date" 
                  required
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                  value={formData.transaction_date}
                  onChange={(e) => setFormData({...formData, transaction_date: e.target.value})}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Ghi chú</label>
                <input 
                  type="text" 
                  className="w-full border border-gray-300 rounded-lg p-2.5 outline-none"
                  value={formData.note}
                  onChange={(e) => setFormData({...formData, note: e.target.value})}
                />
              </div>
              <div className="flex gap-3 pt-4 border-t">
                <button type="button" onClick={closeAndResetForm} className="flex-1 px-4 py-2.5 bg-gray-100 text-gray-700 rounded-lg">Hủy</button>
                <button type="submit" className="flex-1 px-4 py-2.5 bg-blue-600 text-white rounded-lg">{editingId ? 'Cập nhật' : 'Lưu giao dịch'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Transactions;

import { useState, useEffect } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';

const navItems = [
  { path: '/', label: 'Tổng quan', icon: '📊', bg: 'bg-blue-50 text-blue-600' },
  { path: '/transactions', label: 'Giao dịch', icon: '💳', bg: 'bg-emerald-50 text-emerald-600' },
  { path: '/wallets', label: 'Ví tiền', icon: '🏦', bg: 'bg-indigo-50 text-indigo-600' },
  { path: '/debts', label: 'Vay & Mượn', icon: '🤝', bg: 'bg-amber-50 text-amber-600' },
  { path: '/budgets', label: 'Ngân sách', icon: '📈', bg: 'bg-rose-50 text-rose-600' },
  { path: '/plans', label: 'Tiết kiệm', icon: '💰', bg: 'bg-cyan-50 text-cyan-600' },
  { path: '/categories', label: 'Danh mục', icon: '🗂️', bg: 'bg-purple-50 text-purple-600' },
];

const Layout = () => {
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const location = useLocation();

  // Lắng nghe sự kiện cài đặt PWA trên điện thoại / trình duyệt
  useEffect(() => {
    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, []);

  // Tự đóng bảng chọn trang khi chuyển route
  useEffect(() => {
    setLauncherOpen(false);
  }, [location.pathname]);

  const handleInstallPWA = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  const username = localStorage.getItem('username') || 'User';
  const firstLetter = username.charAt(0).toUpperCase();

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    window.location.href = '/login';
  };

  const isActive = (path) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname.startsWith(path);
  };

  const currentPage = navItems.find((item) => isActive(item.path)) || navItems[0];

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      {/* Sidebar bên trái (Chỉ hiển thị trên máy tính / tablet ngang) */}
      <aside className="hidden md:flex w-64 bg-white shadow-lg flex-col shrink-0">
        <div className="h-16 flex items-center justify-center border-b">
          <h1 className="text-2xl font-bold text-blue-600">💎 IceStore Finance</h1>
        </div>
        
        <nav className="flex-1 p-4 space-y-1.5 overflow-y-auto">
          {navItems.map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className={`flex items-center gap-3 px-4 py-2.5 rounded-xl font-medium transition ${
                isActive(item.path)
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-gray-700 hover:bg-blue-50 hover:text-blue-700'
              }`}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>

        <div className="p-4 border-t space-y-2">
          {deferredPrompt && (
            <button
              onClick={handleInstallPWA}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-blue-600 bg-blue-50 rounded-xl hover:bg-blue-100 transition font-medium"
            >
              📲 Cài đặt App
            </button>
          )}
          <button 
            onClick={handleLogout} 
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-red-600 rounded-xl hover:bg-red-50 transition font-medium"
          >
            🚪 Đăng xuất
          </button>
        </div>
      </aside>

      {/* Cột nội dung chính */}
      <div className="flex-1 flex flex-col overflow-hidden w-full">
        {/* Header gọn gàng */}
        <header className="h-14 md:h-16 bg-white shadow-xs border-b border-gray-100 flex items-center justify-between md:justify-end px-4 md:px-6 shrink-0">
          {/* Hiển thị tên app & trang đang xem trên Mobile */}
          <div className="flex items-center gap-2 md:hidden min-w-0">
            <Link to="/" className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white text-sm shadow-xs shrink-0">
              💎
            </Link>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-blue-600 leading-none">IceStore Finance</p>
              <p className="text-sm font-bold text-gray-800 truncate leading-tight mt-0.5">
                {currentPage.icon} {currentPage.label}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {deferredPrompt && (
              <button
                onClick={handleInstallPWA}
                className="md:hidden text-xs bg-blue-50 text-blue-600 font-semibold px-2.5 py-1.5 rounded-lg border border-blue-200"
              >
                📲 Cài App
              </button>
            )}
            <span className="text-xs sm:text-sm font-medium text-gray-700">
              <span className="hidden sm:inline">Xin chào, </span>{username}
            </span>
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-blue-500 flex items-center justify-center text-white text-sm md:text-base font-bold">
              {firstLetter}
            </div>
          </div>
        </header>

        {/* Khu vực hiển thị nội dung các trang con */}
        <main className="flex-1 overflow-x-hidden overflow-y-auto bg-gray-50 p-3.5 sm:p-6 pb-24 md:pb-6">
          <Outlet /> 
        </main>

        {/* === MENU POPUP CHỌN TRANG KHI ẤN VÀO LOGO TRÒN TRÊN ĐIỆN THOẠI === */}
        {launcherOpen && (
          <div className="md:hidden fixed inset-0 z-40 flex flex-col justify-end">
            {/* Lớp nền mờ */}
            <div
              className="fixed inset-0 bg-black/45 backdrop-blur-xs transition-opacity"
              onClick={() => setLauncherOpen(false)}
            />

            {/* Hộp chọn chức năng nổi ngay phía trên nút Logo tròn */}
            <div className="relative z-10 mx-4 mb-24 bg-white rounded-3xl shadow-2xl border border-gray-100 p-5">
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white font-bold shadow-xs">
                    {firstLetter}
                  </div>
                  <div>
                    <p className="text-xs text-gray-400">Chọn chuyên mục</p>
                    <p className="text-sm font-bold text-gray-800">{username}</p>
                  </div>
                </div>
                <button
                  onClick={handleLogout}
                  className="text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 px-3 py-1.5 rounded-full transition"
                >
                  🚪 Đăng xuất
                </button>
              </div>

              {/* Lưới các trang gọn gàng 3 cột */}
              <div className="grid grid-cols-3 gap-3">
                {navItems.map((item) => {
                  const active = isActive(item.path);
                  return (
                    <Link
                      key={item.path}
                      to={item.path}
                      onClick={() => setLauncherOpen(false)}
                      className={`flex flex-col items-center justify-center p-3 rounded-2xl transition active:scale-95 ${
                        active
                          ? 'bg-blue-600 text-white shadow-md ring-2 ring-blue-300'
                          : 'bg-gray-50 text-gray-700 hover:bg-gray-100'
                      }`}
                    >
                      <span
                        className={`w-11 h-11 rounded-xl flex items-center justify-center text-xl mb-1.5 ${
                          active ? 'bg-white/20' : item.bg
                        }`}
                      >
                        {item.icon}
                      </span>
                      <span className="text-xs font-semibold text-center leading-tight">
                        {item.label}
                      </span>
                    </Link>
                  );
                })}
              </div>

              {deferredPrompt && (
                <button
                  onClick={() => {
                    setLauncherOpen(false);
                    handleInstallPWA();
                  }}
                  className="mt-4 w-full py-2.5 rounded-xl bg-blue-50 text-blue-700 font-semibold text-sm border border-blue-200"
                >
                  📲 Cài App ra màn hình chính
                </button>
              )}
            </div>
          </div>
        )}

        {/* === NÚT LOGO TRÒN NỔI DUY NHẤT Ở CẠNH DƯỚI MÀN HÌNH ĐIỆN THOẠI === */}
        <div className="md:hidden fixed bottom-5 left-1/2 -translate-x-1/2 z-50">
          <button
            type="button"
            onClick={() => setLauncherOpen((prev) => !prev)}
            aria-label={launcherOpen ? 'Đóng menu' : 'Mở danh sách trang'}
            className={`w-15 h-15 rounded-full flex items-center justify-center shadow-[0_8px_24px_rgba(37,99,235,0.4)] border-4 border-white transition-all duration-200 active:scale-90 ${
              launcherOpen
                ? 'bg-gray-800 text-white rotate-90 shadow-[0_8px_24px_rgba(0,0,0,0.3)]'
                : 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white hover:scale-105'
            }`}
          >
            {launcherOpen ? (
              <span className="text-2xl font-bold leading-none">✕</span>
            ) : (
              <svg viewBox="0 0 64 64" className="w-8 h-8" fill="none" xmlns="http://www.w3.org/2000/svg">
                <polygon points="18,14 46,14 56,28 32,54 8,28" fill="#ffffff" />
                <polygon points="18,14 46,14 40,28 24,28" fill="#dbeafe" />
                <polygon points="24,28 40,28 32,54" fill="#93c5fd" opacity="0.7" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default Layout;

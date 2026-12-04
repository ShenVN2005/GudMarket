import React, { useState } from 'react';
import type { User } from '../api/types';
import { apiClient, setAuthToken, setRefreshToken } from '../api/client';

interface AuthPageProps {
  mode: 'LOGIN' | 'REGISTER';
  redirectUrl?: string;
  onSwitchMode: (newMode: 'LOGIN' | 'REGISTER') => void;
  onSuccess: (user: User, redirectTo: string) => void;
  onBackToCatalog: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  mode,
  redirectUrl,
  onSwitchMode,
  onSuccess,
  onBackToCatalog,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const safeRedirect = redirectUrl && redirectUrl.startsWith('/') ? redirectUrl : '/';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email || !password) {
      setError('Vui lòng điền đầy đủ email và mật khẩu');
      return;
    }
    if (mode === 'REGISTER' && !fullName.trim()) {
      setError('Vui lòng nhập họ và tên');
      return;
    }
    if (mode === 'REGISTER' && (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))) {
      setError('Mật khẩu cần tối thiểu 8 ký tự, gồm cả chữ và số');
      return;
    }

    setLoading(true);
    try {
      const res =
        mode === 'LOGIN'
          ? await apiClient.login(email, password)
          : await apiClient.register(fullName.trim(), email, password);
      setAuthToken(res.token);
      setRefreshToken(res.refreshToken ?? null);
      onSuccess(res.user, safeRedirect);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Xác thực thất bại');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto my-8 bg-white rounded-2xl shadow-sm border border-zinc-200/80 p-6 sm:p-8 text-zinc-900">
      <div className="flex items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-zinc-900 text-white text-xs font-bold inline-flex items-center justify-center tracking-tight">
            GM
          </span>
          <span className="text-lg font-bold tracking-tight text-zinc-900">GudMarket</span>
        </div>
        <button
          type="button"
          onClick={onBackToCatalog}
          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
        >
          Quay lại trang chủ
        </button>
      </div>

      <div className="mb-5">
        <h1 className="text-xl font-bold tracking-tight text-zinc-900">
          {mode === 'LOGIN' ? 'Đăng nhập GudMarket' : 'Đăng ký tài khoản GudMarket'}
        </h1>
        <p className="text-xs text-zinc-500 mt-1">
          {mode === 'LOGIN'
            ? 'Đăng nhập để mua bán đồ cũ an toàn với cơ chế giữ tiền hộ 48h.'
            : 'Tạo tài khoản mới để bắt đầu đăng bán và mua hàng an toàn.'}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200/60 rounded-xl">
            {error}
          </div>
        )}

        {mode === 'REGISTER' && (
          <div>
            <label htmlFor="auth-fullname" className="block text-xs font-medium text-zinc-700 mb-1">
              Họ và tên
            </label>
            <input
              id="auth-fullname"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Văn A"
              className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-700 mb-1">
            Email
          </label>
          <input
            id="auth-email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@example.com"
            className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-700 mb-1">
            Mật khẩu
          </label>
          <input
            id="auth-password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'REGISTER' ? 'Tối thiểu 8 ký tự (chữ và số)' : 'Nhập mật khẩu'}
            className="w-full h-10 bg-zinc-50 border border-zinc-200 rounded-xl px-3 text-sm focus:bg-white focus:border-zinc-900 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full h-10 mt-2 bg-zinc-900 hover:bg-zinc-800 text-white font-medium text-sm rounded-xl transition-colors shadow-xs cursor-pointer disabled:opacity-50"
        >
          {loading ? 'Đang xử lý...' : mode === 'LOGIN' ? 'Đăng nhập' : 'Tạo tài khoản'}
        </button>

        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => {
              setError(null);
              onSwitchMode(mode === 'LOGIN' ? 'REGISTER' : 'LOGIN');
            }}
            className="text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            {mode === 'LOGIN' ? (
              <>
                Chưa có tài khoản? <span className="font-semibold text-zinc-900 underline">Đăng ký ngay</span>
              </>
            ) : (
              <>
                Đã có tài khoản? <span className="font-semibold text-zinc-900 underline">Đăng nhập</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};

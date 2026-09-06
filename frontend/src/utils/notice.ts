export function showNotice(message: string): void {
  document.getElementById('app-notice')?.remove();

  const root = document.createElement('div');
  root.id = 'app-notice';
  root.className = 'app-notice-backdrop';
  root.innerHTML = '<div class="app-notice"><h3>提示</h3><div class="app-notice-message"></div><button>确定</button></div>';
  root.querySelector('.app-notice-message')!.textContent = message;
  root.querySelector('button')!.onclick = () => root.remove();
  document.body.appendChild(root);
}

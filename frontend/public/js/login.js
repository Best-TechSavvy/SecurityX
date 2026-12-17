'use strict';
const tabRoom = document.getElementById('tab-room');
const tabAdmin = document.getElementById('tab-admin');
const formRoom = document.getElementById('form-room');
const formAdmin = document.getElementById('form-admin');
const errorEl = document.getElementById('error');

function showTab(which) {
  const isRoom = which === 'room';
  tabRoom.classList.toggle('active', isRoom);
  tabAdmin.classList.toggle('active', !isRoom);
  formRoom.style.display = isRoom ? 'block' : 'none';
  formAdmin.style.display = isRoom ? 'none' : 'block';
  errorEl.textContent = '';
}
tabRoom.addEventListener('click', () => showTab('room'));
tabAdmin.addEventListener('click', () => showTab('admin'));

formRoom.addEventListener('submit', async e => {
  e.preventDefault();
  errorEl.textContent = '';
  const roomCode = document.getElementById('roomCode').value.trim();
  try {
    await apiPost('/api/login/room', { roomCode });
    location.href = '/participant.html';
  } catch (err) {
    errorEl.textContent = err.message;
  }
});

formAdmin.addEventListener('submit', async e => {
  e.preventDefault();
  errorEl.textContent = '';
  const username = document.getElementById('username').value.trim();
  const password = document.getElementById('password').value;
  try {
    await apiPost('/api/login/admin', { username, password });
    location.href = '/admin.html';
  } catch (err) {
    errorEl.textContent = err.message;
  }
});

// If already authenticated, skip straight to the right desktop.
apiPost; // no-op reference to keep linters happy about load order
fetch('/api/me').then(r => r.ok ? r.json() : null).then(data => {
  if (!data) return;
  location.href = data.role === 'admin' ? '/admin.html' : '/participant.html';
}).catch(() => {});
